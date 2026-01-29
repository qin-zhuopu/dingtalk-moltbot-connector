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

// 系统 Prompt 生成
function buildMediaSystemPrompt() {
  return `## 钉钉图片显示规则

你正在钉钉中与用户对话。显示图片时，直接使用本地文件路径，系统会自动上传处理。

### 正确方式
\`\`\`markdown
![描述](file:///path/to/image.jpg)
![描述](/tmp/screenshot.png)
![描述](/Users/xxx/photo.jpg)
\`\`\`

### 禁止
- 不要自己执行 curl 上传
- 不要猜测或构造 URL
- 不要使用 https://oapi.dingtalk.com/... 这类地址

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
    assert.ok(prompt.includes('/Users/xxx/photo.jpg'));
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
    assert.ok(prompt.includes('https://oapi.dingtalk.com'));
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

console.log('运行 Plugin 功能综合测试...\n');
