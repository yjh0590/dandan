const assert = require('node:assert')
const { openStore } = require('./store')

const s = openStore(':memory:')
assert.equal(s.toggle('도전', 0), true)
assert.equal(s.toggle('소통', 1), true)
assert.deepEqual(s.words(), ['소통', '도전'])
assert.equal(s.toggle('도전'), false)
assert.equal(s.has('도전'), false)
s.toggle('도전', 9)
assert.deepEqual(s.words(), ['소통', '도전']) // 뺐다 넣어도 원래 자리로 돌아온다
s.set('pin', true)
assert.equal(s.get('pin', false), true)
console.log('ok')
