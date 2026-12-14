// store.js를 가짜 브라우저 저장 공간으로 시험한다.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const KEY = "todo-app.v1";
const source = readFileSync(new URL("../site/store.js", import.meta.url), "utf8");

class FakeStorage extends Map {
  full = false;
  getItem(key) {
    return this.get(key) ?? null;
  }
  setItem(key, value) {
    if (this.full) throw new DOMException("full", "QuotaExceededError");
    this.set(key, value);
  }
  removeItem(key) {
    this.delete(key);
  }
}

// 같은 잠금을 쓰는 탭들이 차례로 실행되게 하는 navigator.locks의 대역
function fakeLocks() {
  let last = Promise.resolve();
  return {
    request(name, run) {
      const result = last.then(run);
      last = result.catch(() => {});
      return result;
    },
  };
}

function openTab(storage, { locks = fakeLocks(), blocked = false } = {}) {
  const listeners = {};
  const window = {
    get localStorage() {
      if (blocked) throw new DOMException("blocked", "SecurityError");
      return storage;
    },
    addEventListener: (type, listener) => (listeners[type] = listener),
  };
  runInNewContext(source, { window, navigator: { locks }, crypto: globalThis.crypto });
  return Object.assign(window.todoStore, { listeners });
}

const entries = (state) => Array.from(state.items, ({ text, done }) => [text, done]);

test("처음에는 비어 있고, 보기만 해서는 아무것도 저장하지 않는다", async () => {
  const storage = new FakeStorage();
  const state = await openTab(storage).load();
  assert.deepEqual(entries(state), []);
  assert.equal(state.backup, null);
  assert.equal(storage.size, 0);
});

test("추가, 완료, 되돌리기, 삭제가 저장되고 다시 열어도 남는다", async () => {
  const storage = new FakeStorage();
  const store = openTab(storage);
  await store.add("우유");
  await store.add("빵");
  const { items } = await store.add("우유");
  await store.setDone(items[2].id, true);
  await store.setDone(items[2].id, true);
  await store.setDone(items[1].id, true);
  await store.setDone(items[1].id, false);
  await store.remove(items[0].id);
  assert.deepEqual(entries(await openTab(storage).load()), [["빵", false], ["우유", true]]);
});

test("두 탭이 동시에 바꿔도 서로의 변경을 잃지 않는다", async () => {
  const storage = new FakeStorage();
  const locks = fakeLocks();
  const [a, b] = [openTab(storage, { locks }), openTab(storage, { locks })];
  await Promise.all(
    Array.from({ length: 20 }, (_, n) => (n % 2 ? a : b).add(`할 일 ${n}`))
  );
  assert.equal((await a.load()).items.length, 20);
});

test("다른 탭에서 지운 항목은 바꾸지 않고 알린다", async () => {
  const storage = new FakeStorage();
  const [a, b] = [openTab(storage), openTab(storage)];
  const { items } = await a.add("우유");
  await a.add("빵");
  await b.remove(items[0].id);
  for (const change of [a.setDone(items[0].id, true), a.remove(items[0].id)]) {
    await assert.rejects(change, (error) => error.missing === true);
  }
  assert.deepEqual(entries(await a.load()), [["빵", false]]);
});

test("다른 탭의 변경만 알린다", () => {
  const { onChange, listeners } = openTab(new FakeStorage());
  let calls = 0;
  onChange(() => (calls += 1));
  listeners.storage({ key: "다른 앱" });
  listeners.pageshow({ persisted: false });
  assert.equal(calls, 0);
  listeners.storage({ key: KEY });
  listeners.storage({ key: null });
  listeners.pageshow({ persisted: true });
  assert.equal(calls, 3);
});

for (const raw of ["", "깨진 {", "{}", "[1]", '[{"id":"1","text":"a"}]', '[{"id":"1","text":"a","done":false},{"id":"1","text":"b","done":false}]']) {
  test(`읽을 수 없는 내용은 따로 보관한다: ${raw || "(빈 값)"}`, async () => {
    const storage = new FakeStorage([[KEY, raw]]);
    const store = openTab(storage);
    const state = await store.load();
    assert.deepEqual(entries(state), []);
    assert.equal(storage.getItem(state.backup), raw);
    await store.add("새 할 일");
    assert.equal(storage.getItem(state.backup), raw);
    assert.deepEqual(entries(await openTab(storage).load()), [["새 할 일", false]]);
  });
}

test("저장 공간이 가득 차면 알리고, 저장된 내용은 그대로 둔다", async () => {
  const storage = new FakeStorage();
  const store = openTab(storage);
  await store.add("우유");
  const before = storage.getItem(KEY);
  storage.full = true;
  await assert.rejects(store.add("빵"), /가득 차서/);
  assert.equal(storage.getItem(KEY), before);

  storage.set(KEY, "깨진 {"); // 보관할 자리도 없으면 원래 내용을 지우지 않는다
  await assert.rejects(store.load(), /가득 차서/);
  assert.equal(storage.getItem(KEY), "깨진 {");
});

test("저장 공간이 막혀 있으면 알린다", async () => {
  const store = openTab(new FakeStorage(), { blocked: true });
  await assert.rejects(store.load(), /저장 공간을 쓸 수 없습니다/);
  await assert.rejects(openTab(null).add("우유"), /저장 공간을 쓸 수 없습니다/);
});
