// 할 일을 이 브라우저(localStorage)에 저장한다. 화면(app.js)은 todoStore만 사용한다.
window.todoStore = (() => {
  // 같은 주소의 다른 페이지와 저장 공간을 함께 쓰므로 이름에 앱 이름을 붙인다.
  const KEY = "todo-app.v1";
  let backup = null; // 읽을 수 없어 따로 보관한 내용의 이름

  const BLOCKED =
    "이 브라우저에서 저장 공간을 쓸 수 없습니다. 쿠키와 사이트 데이터를 막아 두었다면 허용해 주세요.";

  function explain(error) {
    if (error.name === "QuotaExceededError" || error.name === "NS_ERROR_DOM_QUOTA_REACHED") {
      return new Error("저장 공간이 가득 차서 변경하지 못했습니다. 필요 없는 할 일을 지운 뒤 다시 시도해 주세요.");
    }
    if (error.name === "SecurityError") return new Error(BLOCKED);
    return error;
  }

  function isValid(items) {
    return (
      Array.isArray(items) &&
      items.every(
        (item) =>
          item &&
          typeof item.id === "string" &&
          typeof item.text === "string" &&
          typeof item.done === "boolean"
      ) &&
      new Set(items.map((item) => item.id)).size === items.length
    );
  }

  function read(storage) {
    const raw = storage.getItem(KEY);
    if (raw === null) return [];
    try {
      const items = JSON.parse(raw);
      if (isValid(items)) return items;
    } catch {
      // 아래에서 따로 보관한다.
    }
    // 먼저 보관하고 나서 지운다. 보관하지 못하면 원래 내용을 그대로 둔다.
    const name = `${KEY}.damaged-${new Date().toISOString()}`;
    storage.setItem(name, raw);
    storage.removeItem(KEY);
    backup = name;
    return [];
  }

  // 늘 저장된 최신 목록을 다시 읽어 바꾼다. 잠금은 여러 탭이 동시에 바꿀 때
  // 서로의 변경을 덮어쓰지 않게 한다.
  async function update(change) {
    const run = () => {
      const storage = window.localStorage;
      if (!storage) throw new Error(BLOCKED);
      const before = read(storage);
      const items = change(before);
      if (items !== before) storage.setItem(KEY, JSON.stringify(items));
      return { items, backup };
    };
    try {
      return await (navigator.locks ? navigator.locks.request(KEY, run) : run());
    } catch (error) {
      throw explain(error);
    }
  }

  function requireItem(items, id) {
    if (items.some((item) => item.id === id)) return;
    const error = new Error("이미 삭제되었거나 바뀐 항목입니다. 목록을 새로 불러왔습니다.");
    error.missing = true;
    throw error;
  }

  return {
    note: "할 일은 지금 쓰는 이 브라우저에만 저장돼요. 사이트 데이터를 지우면 목록도 사라져요.",
    backupText: "저장된 목록을 읽을 수 없어 빈 목록으로 시작했습니다. 원래 내용은 이 브라우저에 다음 이름으로 보관했습니다.",

    load: () => update((items) => items),

    add: (text) =>
      update((items) => [...items, { id: crypto.randomUUID(), text, done: false }]),

    setDone: (id, done) =>
      update((items) => {
        requireItem(items, id);
        return items.map((item) => (item.id === id ? { ...item, done } : item));
      }),

    remove: (id) =>
      update((items) => {
        requireItem(items, id);
        return items.filter((item) => item.id !== id);
      }),

    // 다른 탭에서 바뀌었거나, 뒤로 가기로 예전 화면이 되살아났을 때 알린다.
    onChange(callback) {
      window.addEventListener("storage", (event) => {
        if (event.key === KEY || event.key === null) callback();
      });
      window.addEventListener("pageshow", (event) => {
        if (event.persisted) callback();
      });
    },
  };
})();
