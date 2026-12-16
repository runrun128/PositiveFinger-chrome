const test = require('node:test');
const assert = require('node:assert/strict');
require('../rust-judge.js');
const engine = require('../engine.js');
test('local Rust checks the whole sentence before awarding', () => {
  for (const text of ['ありがとう', '疲れたけど楽しかった', '不安じゃない']) {
    assert.equal(engine.isPositive(text), true, text);
  }
  for (const text of ['「最高」', '嬉しくない', 'ありがとうと言えなかった', '楽しかったけど疲れた', 'ありがとう'.repeat(1000)]) {
    assert.equal(engine.isPositive(text), false, text);
  }
});
