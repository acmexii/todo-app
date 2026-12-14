const { createApp, nextTick } = Vue;

// 진행 중·완료 보기에서 방금 누른 항목을 잠시 남겨 두는 시간(ms).
// 바뀐 모습을 보여 주고, 잘못 눌렀을 때 바로 되돌릴 수 있게 한다.
const HOLD_TIME = 900;

// 저장소(store.js)가 마지막으로 알려 준 상태와, 아직 끝나지 않은 변경 요청들.
let confirmed = null;
let shownBackup = null; // 이미 알린 보관본은 닫은 뒤 다시 띄우지 않는다
let pending = 0;
let queue = Promise.resolve();
const removing = new Set();

createApp({
  data() {
    return {
      items: [],
      view: "all",
      held: {}, // 보기에서 빠지기 전에 잠시 남겨 둔 항목: id -> 타이머
      fresh: null, // 방금 추가한 항목의 id
      backup: null,
      backupText: todoStore.backupText,
      note: todoStore.note,
      error: "",
      announcement: "",
      loaded: false,
    };
  },

  computed: {
    doneCount() {
      return this.items.filter((item) => item.done).length;
    },
    tabs() {
      const all = this.items.length;
      return [
        { id: "all", name: "전체", count: all },
        { id: "active", name: "진행 중", count: all - this.doneCount },
        { id: "done", name: "완료", count: this.doneCount },
      ];
    },
    visible() {
      if (this.view === "all") return this.items;
      const done = this.view === "done";
      return this.items.filter((item) => item.done === done || item.id in this.held);
    },
    emptyMessage() {
      if (!this.items.length) {
        return this.view === "done"
          ? ["완료한 일이 없어요", "할 일을 추가하고, 끝내면 눌러서 완료하세요."]
          : ["할 일이 없어요", "위 칸에 해야 할 일을 적고 추가해 보세요."];
      }
      return this.view === "done"
        ? ["아직 완료한 일이 없어요", "끝낸 일을 누르면 여기에 모여요."]
        : ["모두 끝냈어요", "진행 중인 일이 없어요."];
    },
  },

  async mounted() {
    await this.load();
    this.$refs.input.focus();
    todoStore.onChange(() => this.change(() => todoStore.load()));
  },

  methods: {
    async load() {
      try {
        confirmed = await todoStore.load();
        this.error = "";
        this.applyConfirmed();
      } catch (error) {
        this.error = error.message;
      }
    },

    applyConfirmed() {
      this.items = confirmed.items.map((item) => ({ ...item }));
      if (confirmed.backup && confirmed.backup !== shownBackup) {
        this.backup = shownBackup = confirmed.backup;
      }
      this.loaded = true;
    },

    // 변경 요청을 한 번에 하나씩 보내 누른 순서를 지킨다. 남은 요청이 없을 때만
    // 저장된 상태를 화면에 반영하므로, 빠르게 눌러도 화면이 예전 상태로 깜빡이지 않는다.
    async change(action) {
      if (!pending) this.error = "";
      pending += 1;
      const job = queue.then(async () => {
        try {
          confirmed = await action();
          return confirmed;
        } catch (error) {
          if (error.missing) confirmed = await todoStore.load();
          throw error;
        }
      });
      queue = job.catch(() => {});
      try {
        return await job;
      } catch (error) {
        this.error = error.message;
        return null;
      } finally {
        pending -= 1;
        if (!pending && confirmed) this.applyConfirmed();
      }
    },

    // 한글 조합을 끝내는 Enter는 추가로 치지 않는다. (229: isComposing이 빠지는 브라우저 대비)
    holdWhileComposing(event) {
      if (event.isComposing || event.keyCode === 229) event.preventDefault();
    },

    async add() {
      // v-model은 조합 중인 글자를 놓치므로 입력창의 값을 직접 읽는다.
      const input = this.$refs.input;
      const text = input.value.trim();
      input.focus();
      if (!text) return;
      input.value = "";
      const result = await this.change(() => todoStore.add(text));
      if (!result) {
        // 적은 내용을 잃지 않게 되돌린다. 그사이 쓴 글이 있으면 앞에 붙인다.
        input.value = input.value ? `${text} ${input.value}` : text;
        return;
      }
      // 새 할 일은 완료 보기에 나오지 않으므로 전체 보기로 옮겨 보여 준다.
      if (this.view === "done") this.show("all");
      this.fresh = result.items.at(-1).id;
      this.announcement = `추가됨: ${text}`;
      await nextTick();
      this.row(this.fresh)?.scrollIntoView({ block: "nearest" });
    },

    toggle(item, event) {
      item.done = event.target.checked;
      if (this.view !== "all") this.hold(item.id);
      const { id, done } = item;
      this.change(() => todoStore.setDone(id, done));
    },

    async remove(item, event) {
      // 더블클릭의 두 번째 클릭이 그 자리로 올라온 다음 항목을 지우지 않게 한다.
      if (event.detail > 1 || removing.has(item.id)) return;
      removing.add(item.id);
      const next = this.neighbor(item.id);
      const usedKeyboard = event.detail === 0;
      const result = await this.change(() => todoStore.remove(item.id));
      removing.delete(item.id);
      if (!result) return;
      this.announcement = `삭제됨: ${item.text}`;
      if (usedKeyboard) (next?.querySelector(".remove") || this.$refs.input).focus();
    },

    show(view) {
      Object.values(this.held).forEach(clearTimeout);
      this.held = {};
      this.fresh = null;
      this.view = view;
      window.scrollTo(0, 0);
    },

    hold(id) {
      clearTimeout(this.held[id]);
      this.held[id] = setTimeout(() => this.release(id), HOLD_TIME);
    },

    async release(id) {
      const hadFocus = this.row(id)?.contains(document.activeElement);
      const next = this.neighbor(id);
      delete this.held[id];
      if (!hadFocus || this.visible.some((item) => item.id === id)) return;
      // 키보드로 쓰던 사람이 위치를 잃지 않게 옆 항목으로 초점을 옮긴다.
      await nextTick();
      const target = next?.querySelector("input") || document.querySelector("[aria-pressed=true]");
      target.focus({ preventScroll: true });
    },

    row(id) {
      return document.querySelector(`li[data-id="${id}"]`);
    },

    neighbor(id) {
      const row = this.row(id);
      return row?.nextElementSibling || row?.previousElementSibling;
    },
  },
}).mount("#app");
