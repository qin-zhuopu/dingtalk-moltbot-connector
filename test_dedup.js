/**
 * 消息去重功能单元测试
 * 运行: node --test test_dedup.js
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';

const PROCESSED_MSGS_TTL = 5 * 60 * 1000; // 5分钟过期
const processedMsgIds = new Set();

function isMessageProcessed(msgId) {
  if (processedMsgIds.has(msgId)) {
    return true;
  }
  processedMsgIds.add(msgId);
  return false;
}

function clearProcessedCache() {
  processedMsgIds.clear();
}

describe('消息去重测试', () => {
  beforeEach(() => {
    clearProcessedCache();
  });

  it('应该处理新消息', () => {
    const msgId = 'msg123';
    assert.strictEqual(isMessageProcessed(msgId), false, '新消息应该返回 false');
    assert.strictEqual(processedMsgIds.has(msgId), true, '消息ID应该被记录');
  });

  it('应该识别重复消息', () => {
    const msgId = 'msg456';
    assert.strictEqual(isMessageProcessed(msgId), false, '第一次应该返回 false');
    assert.strictEqual(isMessageProcessed(msgId), true, '第二次应该返回 true（重复）');
  });

  it('应该正确处理多个不同的消息', () => {
    const msgId1 = 'msg1';
    const msgId2 = 'msg2';
    const msgId3 = 'msg3';

    assert.strictEqual(isMessageProcessed(msgId1), false, 'msg1 第一次');
    assert.strictEqual(isMessageProcessed(msgId2), false, 'msg2 第一次');
    assert.strictEqual(isMessageProcessed(msgId1), true, 'msg1 第二次（重复）');
    assert.strictEqual(isMessageProcessed(msgId3), false, 'msg3 第一次');
    assert.strictEqual(isMessageProcessed(msgId2), true, 'msg2 第二次（重复）');
  });

  it('应该模拟钉钉重发场景', () => {
    // 模拟钉钉消息结构
    const mockDingTalkMessage = {
      msgId: 'msgeDaIzXuUidNuMpHs+kS1vg==',
      conversationId: 'cidYHhZ5C+tzGjjhIk4C/gGSA==',
      text: '帮我看下我的 home repo目录下面有哪些项目'
    };

    // 第一次收到消息
    const firstCall = isMessageProcessed(mockDingTalkMessage.msgId);
    assert.strictEqual(firstCall, false, '第一次收到消息应该处理');

    // 1分钟后钉钉重发（模拟超时重试）
    const retryCall = isMessageProcessed(mockDingTalkMessage.msgId);
    assert.strictEqual(retryCall, true, '重发的消息应该被跳过');
  });

  it('应该在清空缓存后重新处理相同消息', () => {
    const msgId = 'msg789';
    assert.strictEqual(isMessageProcessed(msgId), false, '第一次');
    assert.strictEqual(isMessageProcessed(msgId), true, '第二次（重复）');

    clearProcessedCache();
    assert.strictEqual(isMessageProcessed(msgId), false, '清空后应该重新处理');
  });

  it('应该处理大量消息ID', () => {
    const count = 1000;
    for (let i = 0; i < count; i++) {
      const msgId = `msg${i}`;
      assert.strictEqual(isMessageProcessed(msgId), false, `消息 ${i} 第一次`);
      assert.strictEqual(isMessageProcessed(msgId), true, `消息 ${i} 第二次（重复）`);
    }
    assert.strictEqual(processedMsgIds.size, count, '应该记录了所有消息ID');
  });
});
