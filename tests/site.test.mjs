// 사이트가 하위 주소에서도 열리고, 바깥으로 요청을 보내지 않는지 확인한다.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

const site = new URL("../site/", import.meta.url);
const read = (name) => readFileSync(new URL(name, site), "utf8");
const html = read("index.html");
const manifest = JSON.parse(read("manifest.json"));

test("연결된 파일은 모두 상대 주소이고 실제로 있다", () => {
  const links = [...html.matchAll(/(?:^|\s)(?:href|src)="([^"]+)"/g)]
    .map((match) => match[1])
    .filter((link) => !link.startsWith("data:"));
  links.push(...manifest.icons.map((icon) => icon.src));
  assert.ok(links.includes("store.js") && links.includes("app.js"));
  for (const link of links) {
    assert.doesNotMatch(link, /^(\/|[a-z]+:)/i, link);
    assert.ok(existsSync(new URL(link, site)), link);
  }
  assert.equal(manifest.start_url, "./");
});

test("바깥 주소와 서버 주소를 쓰지 않는다", () => {
  for (const name of ["index.html", "app.js", "store.js", "style.css", "manifest.json"]) {
    const text = read(name).replaceAll("http://www.w3.org/2000/svg", "");
    assert.doesNotMatch(text, /https?:|\/\/[a-z0-9-]+\.[a-z]|\/api\//i, name);
  }
});

test("안내문이 서버나 파일을 말하지 않는다", () => {
  for (const name of ["index.html", "app.js", "store.js"]) {
    assert.doesNotMatch(read(name), /서버|파일/, name);
  }
});
