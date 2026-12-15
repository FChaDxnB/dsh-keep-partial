# dsh-keep-partial

> 截断保字 —— llm服务商以**内容安全类错误**掐断回复时，保留已经生成的文字。

服务商在生成中途以内容安全类错误掐断回复（OpenAI 的 `content_filter`、Gemini 的 `SAFETY`、
Anthropic 的 refusal、DeepSeek 的 `CONTENT_REFUSED`……）时，[DeepSeek Harness](https://github.com/ranxianglei/DSH)
宿主把它当作硬错误，**整条回合丢弃——已生成的字全部损失**。这个插件把那次失败改写成普通的
`max-tokens` 结束，走宿主原生的 max-tokens 提交路径，把已经流出的文本保留下来。

> 只改「失败的收尾方式」，不改任何请求内容。**被过滤的内容本身不会被重发、不会绕过审核**——
> 丢的只是"收尾"，保的只是"已经生成出来的字"。

## 背景：丢字是怎么发生的

```
适配器流出 text-delta …… → 最后一个 chunk 是 finish: { kind: 'error', failure }
                                    │
                        宿主判定为硬错误 → 整条回合丢弃
                                    │
                        ❌ 已生成的全部文字蒸发
```

而 `finish: { kind: 'max-tokens' }` 是宿主的常规收尾路径：提交已生成的部分，回合正常结束。
本插件做的唯一一件事，就是在**严格限定的条件下**把前者改写成后者。

## 工作原理

- 挂在宿主的 `llm/stream` waterfall 上，适配器层的错误也会被宿主转成这条流上的 finish error，
  所以**任何走 `llm/stream` 的适配器都在覆盖范围内**。
- 只在**最后一个 chunk 是 finish error、且错误文案 / 错误码命中内容安全标记**时改写：
  `reason: { kind: 'error', failure }` → `reason: { kind: 'max-tokens' }`。
- 改写前要求本回合确实收到过 `text-delta` / `reasoning-delta`——**没有内容可保时原样放行**，
  让宿主照常报错（避免提交一条空消息）。
- 其余全部原样透传：不改任何请求参数，不碰 `aborted`，不碰网络 / 超时 / 配额 / 鉴权类错误。

识别标记（`index.js` 导出 `MARKER` 与 `SALVAGE_CODES`，可自行扩展）：

| 类别   | 标记                                                                                                         |
| ---- | ---------------------------------------------------------------------------------------------------------- |
| 文案正则 | `content_filter` / `content filter` / `content-filter`、`SAFETY`、`sensitive`、`refus…`、`high risk`、`blocked` |
| 错误码  | `CONTENT_REFUSED`（DeepSeek 官方适配器，不依赖文案）                                                                    |

## 兼容性矩阵

| 服务商 / 路线                                               | 触发形态                                                                                                                                          | 是否触发 |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| OpenAI 及兼容代理（chat completions：Azure、OpenRouter、各类兼容网关） | `Provider finish_reason: content_filter`                                                                                                      | ✅    |
| OpenAI / Azure Responses                               | `Response incomplete: content_filter`                                                                                                         | ✅    |
| AWS Bedrock                                            | `Provider stopped with: content_filtered`                                                                                                     | ✅    |
| Google Gemini / Vertex                                 | `Provider stopped with: SAFETY / IMAGE_SAFETY / BLOCKLIST / PROHIBITED_CONTENT / SPII / RECITATION / LANGUAGE / MODEL_ARMOR` 等安全类 stop reason | ✅    |
| Anthropic                                              | `The model refused to complete the request`；refusal explanation 含 refus / safety 字样时同样命中                                                      | ✅    |
| DeepSeek 官方适配器                                         | 错误码 `CONTENT_REFUSED`，不依赖文案                                                                                                                   | ✅    |
| 智谱等经兼容代理透出的敏感词拦截                                       | `Provider finish_reason: sensitive`                                                                                                           | ✅    |
| 未知兜底与非安全类故障（`pi-ai stream error`、网络、超时、配额、鉴权…）         | —                                                                                                                                             | ❌    |

Gemini 的 `MALFORMED_FUNCTION_CALL` / `TOO_MANY_TOOL_CALLS` / `OTHER` 等**非安全** stop reason
同样会走错误通道，但不匹配标记——不会把真正的故障伪装成截断。

**为什么网络/超时/配额错误不救？** 这类失败意味着"内容可能没传完或没传对"，伪装成正常截断
会让重试逻辑、用量统计和排障全部失真。本插件的立场是：只处理"内容其实已经生成出来了，
却被当成垃圾丢掉"这一种浪费。

## 限制

- max-tokens 提交按宿主语义丢弃 tool-call 块（与正常撞上限一致）。
- 若宿主的重试/续写插件（如 dsh-llm-retry 的 autoContinue）被开启，改写后的 max-tokens
  可能触发透明续写——续写内容再被过滤会再次改写，属预期叠加行为。
- Anthropic 的 refusal 若带自定义 explanation 且文案不含 refus / safety 字样，将不被识别
  （宿主该路径不给错误码，只能认文案）。
- 覆盖的是 DSH 宿主侧；直连各家 API、不经过 DSH 的场景不在范围内。

## 测试

仓库自带回归测试，覆盖 19 条应救样本、13 条应放行样本，以及结构守卫
（非 finish 不碰、非 error finish 不碰）：

```sh
node test-marker.js
# OK 19 salvage + 13 passthrough + structural guards
```

## 安装

要求：DeepSeek Harness ≥ `0.3.0-rc.1`（见 `package.json` 的 `engines.dsh`）。

```sh
dsh plugin --profile <profile> add <本目录路径>
```

改完源码即刻生效于 profile 路径（安装时以 junction 链接源码目录），但运行中的宿主
仍持有旧代码——**重启 DSH 后新版本才会加载**。

卸载：

```sh
dsh plugin --profile <profile> remove dsh-keep-partial
```

（直接告诉你的AI：我要安装这个插件，然后等着就行了）

## 目录结构

```
dsh-keep-partial/
├── index.js           # 插件主体：MARKER / SALVAGE_CODES / shouldSalvage / llm-stream 钩子
├── cordis.patch.yml   # DSH 插件注册补丁
├── package.json       # 包信息（v1.1.0，engines.dsh ^0.3.0-rc.1）
├── icon.svg           # 插件图标
├── locale/            # 中英文案（zh.json / en.json）
├── test-marker.js     # 回归测试
├── LICENSE            # MIT
└── README.md
```

## 常见问题

**Q：改写之后，会把被过滤的内容重新发给服务商吗？**
不会。插件只改最后一个收尾 chunk 的类型，请求内容与已生成文本都不动，没有任何重发行为。

**Q：会影响正常使用吗？**
只有「finish error + 命中标记 + 本回合确有已生成内容」三个条件同时满足才改写，
其余路径原样透传。

**Q：装了之后怎么确认生效？**
跑 `node test-marker.js` 确认代码正确；实际效果上，被安全截断的回复会像正常
撞到 max-tokens 一样显示"已生成的部分"，而不是整条回合消失。

## 更新日志

- **v1.1.0** — 识别面扩展：Gemini 安全类 stop reason、Anthropic refusal、DeepSeek
  `CONTENT_REFUSED` 错误码、`sensitive` 等文案；导出 `MARKER` / `SALVAGE_CODES` /
  `shouldSalvage` 供扩展；新增回归测试。
- **v1.0.0** — 初版：`content_filter` 文案命中时改写为 max-tokens，保留已生成文本。

## License

MIT © 2026 FCha
