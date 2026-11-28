// 2026-11-27(금) [브라우저 기본 확인 창을 사이트 안 팝업으로 바꿔서] 다시 window.confirm이 쓰이지 않는지 확인하는 시험 추가
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

test('화면 코드는 브라우저 기본 확인 창을 쓰지 않는다', () => {
  const root = fileURLToPath(new URL('../src', import.meta.url));
  const used = files(root).filter((p) => /window\.(confirm|alert|prompt)\(/.test(readFileSync(p, 'utf8').replace(/\/\/.*$/gm, '')));
  assert.deepEqual(used, []);
});

test('확인 팝업 제공자가 앱 안에 붙어 있다', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /<ConfirmProvider>[\s\S]*<\/ConfirmProvider>/);
});
