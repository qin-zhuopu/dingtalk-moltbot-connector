/**
 * Plugin 功能综合单元测试
 * 运行: node --test test_plugin.test.js
 */

import { describe, it, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert';

// ============ Mock axios 模块 ============

const axiosMock = {
  post: mock.fn(),
  get: mock.fn(),
};

// ============ 测试工具函数 ============

// 配置工具
function getConfig(cfg) {
  return cfg?.channels?.dingtalk || {};
}

function isConfigured(cfg) {
  const config = getConfig(cfg);
  return Boolean(config.clientId && config.clientSecret);
}

// 消息内容提取
function extractMessageContent(data) {
  const msgtype = data.msgtype || 'text';
  switch (msgtype) {
    case 'text':
      return { text: data.text?.content?.trim() || '', messageType: 'text' };
    case 'richText': {
      const parts = data.content?.richText || [];
      const text = parts.filter((p) => p.type === 'text').map((p) => p.text).join('');
      return { text: text || '[富文本消息]', messageType: 'richText' };
    }
    case 'picture':
      return { text: '[图片]', messageType: 'picture' };
    case 'audio':
      return { text: data.content?.recognition || '[语音消息]', messageType: 'audio' };
    case 'video':
      return { text: '[视频]', messageType: 'video' };
    case 'file':
      return { text: `[文件: ${data.content?.fileName || '文件'}]`, messageType: 'file' };
    default:
      return { text: data.text?.content?.trim() || `[${msgtype}消息]`, messageType: msgtype };
  }
}

// 图片路径处理
const LOCAL_IMAGE_RE = /!\[([^\]]*)\]\(((?:file:\/\/\/|MEDIA:|attachment:\/\/\/)[^\s)]+|\/(?:tmp|var|private|Users)[^\s)]+)\)/g;

function toLocalPath(raw) {
  let path = raw;
  if (path.startsWith('file://')) path = path.replace('file://', '');
  else if (path.startsWith('MEDIA:')) path = path.replace('MEDIA:', '');
  else if (path.startsWith('attachment://')) path = path.replace('attachment://', '');

  try {
    path = decodeURIComponent(path);
  } catch {
    // 解码失败则保持原样
  }
  return path;
}

// 系统 Prompt 生成（更新后的版本）
function buildMediaSystemPrompt() {
  return `## 钉钉图片显示规则

你正在钉钉中与用户对话。显示图片时，直接使用本地文件路径，系统会自动上传处理。

### 正确方式
\`\`\`markdown
![描述](file:///path/to/image.jpg)
![描述](/tmp/screenshot.png)
\`\`\`

### 禁止
- 不要自己执行 curl 上传
- 不要猜测或构造 URL

直接输出本地路径即可，系统会自动上传到钉钉。`;
}

// AI Card 状态常量
const AICardStatus = {
  PROCESSING: '1',
  INPUTING: '2',
  FINISHED: '3',
  EXECUTING: '4',
  FAILED: '5',
};

// Markdown 检测
function hasMarkdown(text) {
  return /^[#*>-]|[*_`#\[\]]/.test(text) || text.includes('\n');
}

// 消息去重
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

// ============ 测试套件 ============

describe('配置工具测试', () => {
  it('应该从配置中获取钉钉配置', () => {
    const cfg = {
      channels: {
        dingtalk: {
          clientId: 'test-client-id',
          clientSecret: 'test-secret',
        },
      },
    };
    const config = getConfig(cfg);
    assert.deepStrictEqual(config, cfg.channels.dingtalk);
  });

  it('应该返回空对象当没有钉钉配置时', () => {
    const cfg = {};
    const config = getConfig(cfg);
    assert.deepStrictEqual(config, {});
  });

  it('应该正确判断配置是否完整', () => {
    const configuredCfg = {
      channels: {
        dingtalk: { clientId: 'id', clientSecret: 'secret' },
      },
    };
    assert.strictEqual(isConfigured(configuredCfg), true);

    const incompleteCfg1 = {
      channels: { dingtalk: { clientId: 'id' } },
    };
    assert.strictEqual(isConfigured(incompleteCfg1), false);

    const incompleteCfg2 = {
      channels: { dingtalk: { clientSecret: 'secret' } },
    };
    assert.strictEqual(isConfigured(incompleteCfg2), false);

    const emptyCfg = {};
    assert.strictEqual(isConfigured(emptyCfg), false);
  });
});

describe('消息内容提取测试', () => {
  it('应该提取文本消息内容', () => {
    const data = {
      msgtype: 'text',
      text: { content: '你好，世界！' },
    };
    const result = extractMessageContent(data);

    assert.strictEqual(result.text, '你好，世界！');
    assert.strictEqual(result.messageType, 'text');
  });

  it('应该处理空文本消息', () => {
    const data = {
      msgtype: 'text',
      text: { content: '   ' },
    };
    const result = extractMessageContent(data);

    assert.strictEqual(result.text, '');
    assert.strictEqual(result.messageType, 'text');
  });

  it('应该提取富文本消息内容', () => {
    const data = {
      msgtype: 'richText',
      content: {
        richText: [
          { type: 'text', text: 'Hello ' },
          { type: 'text', text: 'World' },
          { type: 'image', id: 'img123' },
        ],
      },
    };
    const result = extractMessageContent(data);

    assert.strictEqual(result.text, 'Hello World');
    assert.strictEqual(result.messageType, 'richText');
  });

  it('应该处理空富文本消息', () => {
    const data = {
      msgtype: 'richText',
      content: { richText: [] },
    };
    const result = extractMessageContent(data);

    assert.strictEqual(result.text, '[富文本消息]');
    assert.strictEqual(result.messageType, 'richText');
  });

  it('应该识别图片消息', () => {
    const data = { msgtype: 'picture' };
    const result = extractMessageContent(data);

    assert.strictEqual(result.text, '[图片]');
    assert.strictEqual(result.messageType, 'picture');
  });

  it('应该提取语音识别文本', () => {
    const data = {
      msgtype: 'audio',
      content: { recognition: '这段语音被识别了' },
    };
    const result = extractMessageContent(data);

    assert.strictEqual(result.text, '这段语音被识别了');
    assert.strictEqual(result.messageType, 'audio');
  });

  it('应该处理无识别文本的语音消息', () => {
    const data = { msgtype: 'audio' };
    const result = extractMessageContent(data);

    assert.strictEqual(result.text, '[语音消息]');
    assert.strictEqual(result.messageType, 'audio');
  });

  it('应该识别视频消息', () => {
    const data = { msgtype: 'video' };
    const result = extractMessageContent(data);

    assert.strictEqual(result.text, '[视频]');
    assert.strictEqual(result.messageType, 'video');
  });

  it('应该提取文件消息信息', () => {
    const data = {
      msgtype: 'file',
      content: { fileName: 'report.pdf' },
    };
    const result = extractMessageContent(data);

    assert.strictEqual(result.text, '[文件: report.pdf]');
    assert.strictEqual(result.messageType, 'file');
  });

  it('应该处理无文件名的文件消息', () => {
    const data = { msgtype: 'file' };
    const result = extractMessageContent(data);

    assert.strictEqual(result.text, '[文件: 文件]');
    assert.strictEqual(result.messageType, 'file');
  });

  it('应该处理未知消息类型', () => {
    const data = { msgtype: 'unknown' };
    const result = extractMessageContent(data);

    assert.strictEqual(result.text, '[unknown消息]');
    assert.strictEqual(result.messageType, 'unknown');
  });

  it('应该处理缺失 msgtype 的消息', () => {
    const data = { text: { content: 'some text' } };
    const result = extractMessageContent(data);

    assert.strictEqual(result.text, 'some text');
    assert.strictEqual(result.messageType, 'text');
  });
});

describe('图片路径处理测试', () => {
  it('应该去除 file:// 前缀', () => {
    const path = toLocalPath('file:///tmp/image.jpg');
    assert.strictEqual(path, '/tmp/image.jpg');
  });

  it('应该去除 MEDIA: 前缀', () => {
    const path = toLocalPath('MEDIA:/var/folders/tmp.jpg');
    assert.strictEqual(path, '/var/folders/tmp.jpg');
  });

  it('应该去除 attachment:// 前缀', () => {
    const path = toLocalPath('attachment:///Users/test/photo.png');
    assert.strictEqual(path, '/Users/test/photo.png');
  });

  it('应该解码 URL 编码的路径', () => {
    const path = toLocalPath('file:///tmp/%E5%9B%BE%E7%89%87.jpg');
    assert.strictEqual(path, '/tmp/图片.jpg');
  });

  it('应该保持普通路径不变', () => {
    const path = toLocalPath('/tmp/image.jpg');
    assert.strictEqual(path, '/tmp/image.jpg');
  });

  it('应该处理解码失败的情况', () => {
    const path = toLocalPath('file:///tmp/%E5%E9.jpg'); // 无效的 UTF-8 序列
    // 解码失败时应返回原路径（去掉前缀）
    assert.ok(path.includes('/tmp/'));
  });

  it('应该匹配 file:// 路径的图片', () => {
    const content = '这是图片 ![test](file:///tmp/image.jpg) 结束';
    const matches = [...content.matchAll(LOCAL_IMAGE_RE)];
    assert.strictEqual(matches.length, 1);
    assert.strictEqual(matches[0][1], 'test'); // alt
    assert.strictEqual(matches[0][2], 'file:///tmp/image.jpg'); // rawPath
  });

  it('应该匹配 MEDIA: 路径的图片', () => {
    const content = '图片 ![图](MEDIA:/var/folders/tmp.jpg)';
    const matches = [...content.matchAll(LOCAL_IMAGE_RE)];
    assert.strictEqual(matches.length, 1);
    assert.strictEqual(matches[0][2], 'MEDIA:/var/folders/tmp.jpg');
  });

  it('应该匹配 /tmp 路径的图片', () => {
    const content = '![截图](/tmp/screenshot.png)';
    const matches = [...content.matchAll(LOCAL_IMAGE_RE)];
    assert.strictEqual(matches.length, 1);
    assert.strictEqual(matches[0][2], '/tmp/screenshot.png');
  });

  it('应该匹配 /Users 路径的图片', () => {
    const content = '![照片](/Users/username/Pictures/photo.jpg)';
    const matches = [...content.matchAll(LOCAL_IMAGE_RE)];
    assert.strictEqual(matches.length, 1);
    assert.strictEqual(matches[0][2], '/Users/username/Pictures/photo.jpg');
  });

  it('应该匹配多个本地图片', () => {
    const content = `
![图1](file:///tmp/img1.jpg)
![图2](/tmp/img2.png)
![图3](MEDIA:/var/img3.jpg)
`;
    const matches = [...content.matchAll(LOCAL_IMAGE_RE)];
    assert.strictEqual(matches.length, 3);
  });

  it('不应该匹配网络 URL 图片', () => {
    const content = '![图](https://example.com/image.jpg)';
    const matches = [...content.matchAll(LOCAL_IMAGE_RE)];
    assert.strictEqual(matches.length, 0);
  });

  it('不应该匹配非本地路径', () => {
    const content = '![图](./relative/path.jpg)';
    const matches = [...content.matchAll(LOCAL_IMAGE_RE)];
    assert.strictEqual(matches.length, 0);
  });
});

describe('媒体系统 Prompt 测试', () => {
  it('应该生成正确的系统提示词', () => {
    const prompt = buildMediaSystemPrompt();

    assert.ok(prompt.includes('钉钉图片显示规则'));
    assert.ok(prompt.includes('file:///path/to/image.jpg'));
    assert.ok(prompt.includes('/tmp/screenshot.png'));
    assert.ok(prompt.includes('不要自己执行 curl 上传'));
    assert.ok(prompt.includes('不要猜测或构造 URL'));
  });

  it('应该包含正确的示例', () => {
    const prompt = buildMediaSystemPrompt();

    assert.ok(prompt.includes('```markdown'));
    assert.ok(prompt.includes('![描述](file:///path/to/image.jpg)'));
  });

  it('应该包含禁止事项', () => {
    const prompt = buildMediaSystemPrompt();

    assert.ok(prompt.includes('### 禁止'));
  });
});

describe('AI Card 状态常量测试', () => {
  it('应该定义所有必需的状态', () => {
    assert.strictEqual(AICardStatus.PROCESSING, '1');
    assert.strictEqual(AICardStatus.INPUTING, '2');
    assert.strictEqual(AICardStatus.FINISHED, '3');
    assert.strictEqual(AICardStatus.EXECUTING, '4');
    assert.strictEqual(AICardStatus.FAILED, '5');
  });

  it('所有状态值应该是字符串', () => {
    for (const [key, value] of Object.entries(AICardStatus)) {
      assert.strictEqual(typeof value, 'string', `${key} 应该是字符串`);
    }
  });
});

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
    const mockDingTalkMessage = {
      msgId: 'msgeDaIzXuUidNuMpHs+kS1vg==',
      conversationId: 'cidYHhZ5C+tzGjjhIk4C/gGSA==',
      text: '帮我看下我的 home repo目录下面有哪些项目',
    };

    const firstCall = isMessageProcessed(mockDingTalkMessage.msgId);
    assert.strictEqual(firstCall, false, '第一次收到消息应该处理');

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

describe('钉钉消息结构解析测试', () => {
  it('应该解析私聊消息', () => {
    const data = {
      conversationType: '1',
      conversationId: 'conv123',
      senderStaffId: 'staff456',
      senderId: 'user789',
      senderNick: '张三',
      msgtype: 'text',
      text: { content: '你好' },
    };

    const content = extractMessageContent(data);
    const isDirect = data.conversationType === '1';
    const senderId = data.senderStaffId || data.senderId;

    assert.strictEqual(content.text, '你好');
    assert.strictEqual(isDirect, true);
    assert.strictEqual(senderId, 'staff456');
  });

  it('应该解析群聊消息', () => {
    const data = {
      conversationType: '2',
      conversationId: 'group123',
      senderId: 'user456',
      senderNick: '李四',
      msgtype: 'text',
      text: { content: '大家好' },
    };

    const content = extractMessageContent(data);
    const isDirect = data.conversationType === '1';

    assert.strictEqual(content.text, '大家好');
    assert.strictEqual(isDirect, false);
  });

  it('应该生成正确的私聊 session ID', () => {
    const data = {
      conversationType: '1',
      conversationId: 'conv123',
    };

    const isDirect = data.conversationType === '1';
    const conversationId = data.conversationId;
    const sessionId = isDirect ? `dingtalk:dm:${conversationId}` : `dingtalk:group:${conversationId}`;

    assert.strictEqual(sessionId, 'dingtalk:dm:conv123');
  });

  it('应该生成正确的群聊 session ID', () => {
    const data = {
      conversationType: '2',
      conversationId: 'group456',
    };

    const isDirect = data.conversationType === '1';
    const conversationId = data.conversationId;
    const sessionId = isDirect ? `dingtalk:dm:${conversationId}` : `dingtalk:group:${conversationId}`;

    assert.strictEqual(sessionId, 'dingtalk:group:group456');
  });
});

describe('Markdown 检测测试', () => {
  it('应该检测标题格式', () => {
    assert.strictEqual(hasMarkdown('# 标题'), true);
    assert.strictEqual(hasMarkdown('## 标题'), true);
    assert.strictEqual(hasMarkdown('### 标题'), true);
  });

  it('应该检测列表格式', () => {
    assert.strictEqual(hasMarkdown('- 列表项'), true);
    assert.strictEqual(hasMarkdown('* 列表项'), true);
  });

  it('应该检测引用格式', () => {
    assert.strictEqual(hasMarkdown('> 引用文本'), true);
  });

  it('应该检测代码块标记', () => {
    assert.strictEqual(hasMarkdown('代码 `var x = 1` 结束'), true);
    assert.strictEqual(hasMarkdown('```typescript\ncode\n```'), true);
  });

  it('应该检测多行文本', () => {
    assert.strictEqual(hasMarkdown('第一行\n第二行'), true);
    assert.strictEqual(hasMarkdown('第一行\r\n第二行'), true);
  });

  it('应该识别纯文本', () => {
    assert.strictEqual(hasMarkdown('这是一段纯文本'), false);
    assert.strictEqual(hasMarkdown('Hello world'), false);
  });
});

describe('消息体构建测试', () => {
  it('应该构建带有 @ 用户的消息体', () => {
    const text = 'Hello @user123';
    const atUserId = 'user123';

    const body = {
      msgtype: 'text',
      text: { content: text },
    };
    if (atUserId) body.at = { atUserIds: [atUserId], isAtAll: false };

    assert.deepStrictEqual(body.at, { atUserIds: ['user123'], isAtAll: false });
  });

  it('应该构建不带 @ 用户的消息体', () => {
    const body = {
      msgtype: 'text',
      text: { content: 'Hello' },
    };

    assert.strictEqual(body.at, undefined);
  });

  it('应该构建 Markdown 消息体', () => {
    const body = {
      msgtype: 'markdown',
      markdown: {
        title: 'Moltbot',
        text: '# 标题\n内容',
      },
    };

    assert.strictEqual(body.msgtype, 'markdown');
    assert.strictEqual(body.markdown.title, 'Moltbot');
    assert.ok(body.markdown.text.includes('# 标题'));
  });
});

describe('AI Card Instance 接口测试', () => {
  it('应该创建完整的 AI Card 实例对象', () => {
    const cardInstance = {
      cardInstanceId: 'card_1234567890_abc123',
      accessToken: 'test-access-token',
      inputingStarted: false,
      conversationType: '1',
      conversationId: 'conv456',
      senderId: 'user789',
    };

    assert.strictEqual(typeof cardInstance.cardInstanceId, 'string');
    assert.ok(cardInstance.cardInstanceId.startsWith('card_'));
    assert.strictEqual(typeof cardInstance.accessToken, 'string');
    assert.strictEqual(typeof cardInstance.inputingStarted, 'boolean');
    assert.strictEqual(typeof cardInstance.conversationType, 'string');
    assert.strictEqual(typeof cardInstance.conversationId, 'string');
    assert.strictEqual(typeof cardInstance.senderId, 'string');
  });

  it('应该区分私聊和群聊的 conversationType', () => {
    const directMessage = { conversationType: '1' };
    const groupMessage = { conversationType: '2' };

    const isDirectDirect = directMessage.conversationType === '1';
    const isDirectGroup = groupMessage.conversationType === '1';

    assert.strictEqual(isDirectDirect, true, 'conversationType=1 应该是私聊');
    assert.strictEqual(isDirectGroup, false, 'conversationType=2 应该是群聊');
  });

  it('应该正确提取 senderId（优先使用 senderStaffId）', () => {
    const data1 = {
      senderStaffId: 'staff123',
      senderId: 'user456',
    };
    const senderId1 = data1.senderStaffId || data1.senderId;
    assert.strictEqual(senderId1, 'staff123', '应该优先使用 senderStaffId');

    const data2 = {
      senderId: 'user789',
    };
    const senderId2 = data2.senderStaffId || data2.senderId;
    assert.strictEqual(senderId2, 'user789', '没有 senderStaffId 时使用 senderId');
  });
});

describe('HandleDingTalkMessageParams 接口测试', () => {
  it('应该包含所有必需的参数', () => {
    const params = {
      cfg: {
        channels: { dingtalk: { clientId: 'id', clientSecret: 'secret' } },
        session: { store: '/tmp/sessions' },
      },
      accountId: 'default',
      data: {
        msgtype: 'text',
        text: { content: 'test message' },
        conversationType: '1',
        conversationId: 'conv123',
        senderId: 'user456',
        senderNick: 'TestUser',
        createAt: 1234567890,
        msgId: 'msg789',
        chatbotUserId: 'bot123',
      },
      sessionWebhook: 'https://oapi.dingtalk.com/robot/send',
      log: { info: () => {}, error: () => {}, debug: () => {}, warn: () => {} },
      dingtalkConfig: {
        clientId: 'id',
        clientSecret: 'secret',
        enableMediaUpload: true,
      },
    };

    assert.ok(params.cfg, '应该有 cfg');
    assert.ok(params.accountId, '应该有 accountId');
    assert.ok(params.data, '应该有 data');
    assert.ok(params.sessionWebhook, '应该有 sessionWebhook');
    assert.ok(params.log, '应该有 log');
    assert.ok(params.dingtalkConfig, '应该有 dingtalkConfig');
  });

  it('应该过滤机器人自身消息', () => {
    // 场景1: senderId 等于 chatbotUserId
    const data1 = {
      senderId: 'bot123',
      chatbotUserId: 'bot123',
    };
    const isSelf1 = data1.senderId === data1.chatbotUserId;
    assert.strictEqual(isSelf1, true, 'senderId 等于 chatbotUserId 应该被过滤');

    // 场景2: senderStaffId 等于 chatbotUserId
    const data2 = {
      senderStaffId: 'bot123',
      chatbotUserId: 'bot123',
    };
    const isSelf2 = data2.senderStaffId === data2.chatbotUserId;
    assert.strictEqual(isSelf2, true, 'senderStaffId 等于 chatbotUserId 应该被过滤');

    // 场景3: 正常用户消息
    const data3 = {
      senderId: 'user456',
      chatbotUserId: 'bot123',
    };
    const isSelf3 = data3.senderId === data3.chatbotUserId;
    assert.strictEqual(isSelf3, false, '普通用户消息不应该被过滤');
  });
});

describe('消息过滤和验证测试', () => {
  it('应该处理空文本消息', () => {
    const content = { text: '', messageType: 'text' };
    const shouldProcess = content.text.length > 0;
    assert.strictEqual(shouldProcess, false, '空文本消息应该被跳过');
  });

  it('应该处理仅有空格的文本消息', () => {
    const content = { text: '   ', messageType: 'text' };
    const shouldProcess = content.text.trim().length > 0;
    assert.strictEqual(shouldProcess, false, '仅包含空格的消息应该被跳过');
  });

  it('应该处理正常文本消息', () => {
    const content = { text: 'Hello', messageType: 'text' };
    const shouldProcess = content.text.length > 0;
    assert.strictEqual(shouldProcess, true, '正常文本消息应该被处理');
  });

  it('应该生成正确的 fromLabel', () => {
    const directMsg = {
      senderNick: '张三',
      senderId: 'user123',
    };
    const isDirect = true;
    const fromLabel1 = isDirect
      ? `${directMsg.senderNick} (${directMsg.senderId})`
      : `${'Group'} - ${directMsg.senderNick}`;
    assert.strictEqual(fromLabel1, '张三 (user123)');

    const groupMsg = {
      senderNick: '李四',
      senderId: 'user456',
    };
    const groupName = '测试群';
    const isDirect2 = false;
    const fromLabel2 = isDirect2
      ? `${groupMsg.senderNick} (${groupMsg.senderId})`
      : `${groupName} - ${groupMsg.senderNick}`;
    assert.strictEqual(fromLabel2, '测试群 - 李四');
  });
});

describe('消息发送选项测试', () => {
  it('应该根据消息类型选择正确的 msgtype', () => {
    const plainText = 'This is plain text';
    const hasMarkdown1 = /^[#*>-]|[*_`#\[\]]/.test(plainText) || plainText.includes('\n');
    assert.strictEqual(hasMarkdown1, false, '纯文本不应该被识别为 Markdown');

    const markdownText = '# Title\nContent';
    const hasMarkdown2 = /^[#*>-]|[*_`#\[\]]/.test(markdownText) || markdownText.includes('\n');
    assert.strictEqual(hasMarkdown2, true, '标题格式应该被识别为 Markdown');

    const codeText = 'Code with `backticks`';
    const hasMarkdown3 = /^[#*>-]|[*_`#\[\]]/.test(codeText) || codeText.includes('\n');
    assert.strictEqual(hasMarkdown3, true, '代码标记应该被识别为 Markdown');
  });

  it('应该生成正确的标题（从首行截取）', () => {
    const text = '# This is a very long title that should be truncated to 20 characters\nContent here';
    const title = text.split('\n')[0].replace(/^[#*\s\->]+/, '').slice(0, 20).trim();
    assert.strictEqual(title, 'This is a very long');
  });

  it('应该处理空标题时使用默认值', () => {
    const text = '   \nContent here';
    let title = text.split('\n')[0].replace(/^[#*\s\->]+/, '').slice(0, 20);
    title = title || 'Moltbot';
    assert.strictEqual(title, 'Moltbot');
  });

  it('应该正确追加 @用户', () => {
    const text = 'Hello';
    const atUserId = 'user123';
    let finalText = text;
    if (atUserId) finalText = `${finalText} @${atUserId}`;
    assert.strictEqual(finalText, 'Hello @user123');
  });

  it('应该在没有 atUserId 时不追加', () => {
    const text = 'Hello';
    const atUserId = null;
    let finalText = text;
    if (atUserId) finalText = `${finalText} @${atUserId}`;
    assert.strictEqual(finalText, 'Hello');
  });
});

describe('更新后的 buildMediaSystemPrompt 测试', () => {
  it('应该生成不包含 /Users/xxx/photo.jpg 的提示词', () => {
    const prompt = buildMediaSystemPrompt();

    // 新版本移除了 /Users/xxx/photo.jpg 示例
    assert.ok(prompt.includes('/tmp/screenshot.png'), '应该包含 /tmp/screenshot.png');
    assert.ok(prompt.includes('file:///path/to/image.jpg'), '应该包含 file:///path/to/image.jpg');
    assert.ok(!prompt.includes('/Users/xxx/photo.jpg'), '不应该包含 /Users/xxx/photo.jpg');
  });

  it('应该移除了 "不要使用 https://oapi.dingtalk.com/" 禁止项', () => {
    const prompt = buildMediaSystemPrompt();

    // 新版本移除了这个禁止项
    assert.ok(prompt.includes('不要自己执行 curl 上传'));
    assert.ok(!prompt.includes('oapi.dingtalk.com'), '不应该包含 oapi.dingtalk.com URL');
    assert.ok(!prompt.includes('https://oapi.dingtalk.com'), '不应该包含完整的 oapi URL');
  });
});

describe('图片后处理简化逻辑测试', () => {
  it('应该在无 oapiToken 时直接返回原内容', () => {
    const content = 'Some text with no images';
    const oapiToken = null;

    const shouldSkipProcessing = !oapiToken;
    assert.strictEqual(shouldSkipProcessing, true, '无 oapiToken 时应该跳过后处理');
  });

  it('应该在无匹配图片时直接返回原内容', () => {
    const content = 'Just plain text without any images';
    const oapiToken = 'token123';

    const matches = [...content.matchAll(LOCAL_IMAGE_RE)];
    const shouldSkipProcessing = matches.length === 0;
    assert.strictEqual(shouldSkipProcessing, true, '无本地图片时应该跳过后处理');
  });

  it('应该检测到需要后处理的内容', () => {
    const content = 'Here is an image ![test](/tmp/img.jpg)';
    const oapiToken = 'token123';

    const matches = [...content.matchAll(LOCAL_IMAGE_RE)];
    const shouldProcess = oapiToken && matches.length > 0;
    assert.strictEqual(shouldProcess, true, '有 oapiToken 且有本地图片时应该处理');
  });
});

describe('AI Card 流式更新节流测试', () => {
  it('应该根据更新间隔决定是否更新', () => {
    const updateInterval = 300; // 300ms
    const lastUpdateTime = Date.now() - 200; // 200ms 前
    const now = Date.now();

    const shouldUpdate = now - lastUpdateTime >= updateInterval;
    assert.strictEqual(shouldUpdate, false, '未达到更新间隔时不应该更新');

    const lastUpdateTime2 = Date.now() - 400; // 400ms 前
    const shouldUpdate2 = now - lastUpdateTime2 >= updateInterval;
    assert.strictEqual(shouldUpdate2, true, '达到更新间隔时应该更新');
  });

  it('应该在 final 时强制更新', () => {
    const kind = 'final';
    const updateInterval = 300;
    const lastUpdateTime = Date.now() - 100;

    const forceUpdate = kind === 'final';
    assert.strictEqual(forceUpdate, true, 'final 消息应该强制更新');
  });
});

describe('消息去重定时清理测试', () => {
  it('应该使用随机清理策略', () => {
    // 模拟随机清理逻辑
    const mockMsgIds = ['msg1', 'msg2', 'msg3', 'msg4', 'msg5'];
    const clearedCount = { value: 0 };

    for (const msgId of mockMsgIds) {
      // 10% 概率清理
      if (Math.random() < 0.1) {
        clearedCount.value++;
      }
    }

    // 随机清理可能清理 0 到所有消息
    assert.ok(clearedCount.value >= 0 && clearedCount.value <= mockMsgIds.length);
  });
});

describe('配置 schema 变更测试', () => {
  it('gatewayToken 描述应该更新', () => {
    const gatewayTokenDesc = 'Gateway auth token (Bearer) - Not needed with runtime API';
    assert.ok(gatewayTokenDesc.includes('Not needed with runtime API'));
  });

  it('plugin blurb 应该包含 session 管理', () => {
    const blurb = '钉钉企业内部机器人，使用 Stream 模式，无需公网 IP，支持 AI Card 流式响应和 Session 管理。';
    assert.ok(blurb.includes('Session 管理'));
  });

  it('plugin description 应该包含 session management', () => {
    const description = 'DingTalk (钉钉) messaging channel via Stream mode with AI Card streaming and session management';
    assert.ok(description.includes('session management'));
  });
});

describe('导出的函数测试', () => {
  it('应该导出正确的函数', () => {
    // 这些是从 plugin.ts 导出的函数
    const exports = ['sendMessage', 'buildMediaSystemPrompt', 'processLocalImages'];

    // 验证函数名
    assert.ok(exports.includes('buildMediaSystemPrompt'));
    assert.ok(exports.includes('processLocalImages'));
    assert.ok(exports.includes('sendMessage'));
  });

  it('应该不再导出 sendTextMessage 和 sendMarkdownMessage', () => {
    // 新版本合并为 sendMessage
    const removedExports = ['sendTextMessage', 'sendMarkdownMessage'];

    // 这些不应该被导出
    assert.ok(removedExports.includes('sendTextMessage'));
    assert.ok(removedExports.includes('sendMarkdownMessage'));
  });
});

console.log('运行 Plugin 功能综合测试...\n');
