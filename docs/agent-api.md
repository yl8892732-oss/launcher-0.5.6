# 启动器 0.5.7 · 规划 API 接入与使用规则

[打开本机 DeepSeek API 设置](http://localhost:8787/?api=1)。默认仍为模拟规划。个人测试可使用自己的临时密钥，原有服务端密钥模式继续仅限本机。提醒、手动计划和本机记忆均不需要密钥。

## 0.5.3 · 分行与有限追问

分行沿用同源 POST /api/agent/plan 和个人密钥协议。旧 /api/organize 继续返回 410。用户先检查原文，再主动同意本次调用。正文仅含 runId、taskRef、provider（deepseek）、intent（organize）及 raw（非空，最多 1000 个 UTF-16 码元）。不发送现有清单和偏好。每次调用一次模型，只允许 propose_tasks，最多 2000 个输出 token。工具返回 items，每行仅 title、source 和 choice。source 必须是原文连续片段，最多 12 行。HTTP 响应含 runId、taskRef、operation 及 items，行字段为 text、source、choice。first 最多一个，later 表示稍后，skip 表示待判断。应用提供预览、改字和重新分组，明确保存后才写入。未启用个人密钥时仍可手动分行。

任务规划时，用户自述的卡点最多 400 字，和所选原因一起显示在 context 供确认。可选 followups 数组只保留当前任务最多两轮，每轮仅 question（模型的追问或前一条建议）、answer（本次补充），各 1–200 个 UTF-16 码元。每次都重新确认，按一次独立规划计费与限流。收到三次有效回答后本次界面不再请求。关闭后不持久化对话，采用后仅保存步骤。协议限制每次携带的历史条数，重新进入可开始新的规划。原有设备及全局配额仍生效。

## 0.5.2 · 可选的本机记忆

选择「加密记住 30 天」会立即将密钥经本机回环地址发送到本地 Worker 加密，不调用模型。仅在私人设备使用。选择临时模式则沿用下一节流程。首次升级需要重新输入一次，旧页面没有迁移凭据功能。

- Worker 使用单独的 LAUNCHER_COOKIE_KEY（32 字节安全随机数的小写十六进制，由启动脚本自动生成，仅保存在本机 .local/）。AES-GCM 每次生成新 IV，绑定来源和本机设备摘要，服务端复核到期时间。更换此 Secret 将使原凭据全部失效。没有此配置时只用临时模式。
- POST /api/agent/key/save、status、delete 均要求相同 Origin 和 X-Agent-Device 设备凭据。仅 save 接收 Authorization Bearer 个人密钥。浏览器接收加密的 __Host-launcher-key Cookie，带 Secure、HttpOnly、SameSite=Strict 和 Path=/。状态只返回 saved、available 和可选 expiry（毫秒）。使用时 POST /api/agent/plan，provider 为 deepseek，携带 Cookie、X-Agent-Device 与 X-Agent-Key: saved，不再传个人密钥明文。失效返回 401 key_expired。
- 删除使当前浏览器 Cookie 过期，无法远程作废已复制的 Cookie 与设备凭据组合。若设备丢失、浏览器密码管理器误存或怀疑泄露，请直接在 DeepSeek 撤销原密钥。不要采集 Authorization、Cookie、Set-Cookie、X-Agent-Device 或完整请求日志。恶意扩展、已控制的设备和 Worker 部署权限仍有风险。
- 规划可选 context 补充本次要求，最多 500 个 UTF-16 码元。输入疑似密钥会拦截。规划正文上限 8192 字节，通知仍为 4096。当前步骤优先于已完成数量，明确序号不符时返回 502 scope_mismatch。此校验只覆盖部分常见中文序号，采用前仍请检查语义。

## 网页个人密钥测试（临时模式）

1. 在设置顶部展开「DeepSeek API · 配置与测试」，粘贴专用测试 Key，点「本页启用 · 暂不调用」。这一步只校验格式，不验证余额或联网。不要在聊天里粘贴密钥。不要在共用设备上使用。
2. 保持标签页打开。经你同意后，点「同意计费并测试一次」会提交虚构的论文第三步，要求返回一个 8 分钟内的动作。页面显示耗时和结果。可以分享结果或错误提示，请勿分享请求头、网络日志或填有密钥的截图。
3. 关闭设置，在同一标签页开始任务 → 帮我分步 → 确认显示 DeepSeek 测试 → 检查发送范围 → 同意计费并生成草稿。0.5.7 个人规划每次确认调用模型一次。失败不退回模拟，不自动重试。结束后清除密钥，或刷新页面。关闭设置本身不清除。
4. 密钥暂存在标签页内存，确认调用时经 Cloudflare Worker 转发至固定 DeepSeek 地址。应用不写入本地存储、备份或 D1，不提供密钥回读接口。请关闭浏览器密码保存、网络录制和请求头采集。填入手机或另一台设备的密钥不会同步给开发者。以后需要开发者在本机独立运行命令时可用第 2 节的 .dev.vars 方式。
5. GET /api/agent/config 返回 {"provider":"mock","personal":true} 表示支持个人测试。仅在此模式下，个人请求的 provider 为 deepseek，Authorization 为 Bearer 加个人密钥，X-Agent-Device 为 Bearer 加原设备凭据。其余字段与第 3 节一致。个人模式固定 deepseek-flash，不使用站点密钥。沿用模拟站全局次数限制，另按每设备 UTC 当日累计规划少于 20 次准入，模拟次数也计入。错误 provider_key、provider_balance、provider_denied、provider_request 分别检查密钥、余额、权限或模型参数。

下文为本地开发和默认设备凭据协议。

## 1 · 本机模拟

在根目录按 [README](../README.md) 安装后运行 npm start。浏览器打开 http://localhost:8787/ 。默认使用模拟规划。npm test 使用虚构数据和模拟出站请求。

## 2 · 个人 API 测试

访问 [本机设置](http://localhost:8787/?api=1)，仅使用自己的密钥。优先选择临时模式，点击页面中的测试按钮会产生真实费用。此版本不自动读取系统中的 DeepSeek 密钥。只绑定 IPv4 回环接口，不要公开端口。由本机 Worker 通过 HTTPS 请求 DeepSeek。

## 3 · 同源 HTTP 协议

GET /api/agent/config 无需凭据，返回 {"provider":"mock"}、{"provider":"deepseek"} 或 {"provider":"off"}。off 停用规划。配置只描述模式，不能保证数据库、密钥或上游可用。

POST /api/agent/plan 要求 Origin 等于目标协议、主机及端口。浏览器自动设置。Content-Type 为 application/json，可跟字符集。正文严格 UTF-8，最多 8192 字节，任何对象都拒绝未知字段。Authorization 使用 Bearer 加一个空格及 **32 个随机字节的无填充 base64url 编码**，共 43 个编码字符。客户端为当前浏览器生成并保存在本机，和通知凭据分开。它只用于限流与去重。默认协议不要传供应商密钥。个人模式仅按上文专用请求头传递。所有响应均为 JSON、no-store，不经离线缓存。旧 /api/organize 返回 410。

~~~json
{
  "provider":"mock","runId":"demo-run-00000001","taskRef":"demo-ref-00000001","revision":12,
  "intent":"suggest_next","goal":"写论文","availableMinutes":8,
  "current":{"id":"step","done":2,"title":"论证第一个观点","cue":"已经找到两篇文献"},
  "paceHintMinutes":15
}
~~~

| 字段 | 规则 |
| --- | --- |
| provider | 必填，等于刚刚向用户展示的 mock 或 deepseek。模式变化需重新预览和同意 |
| runId、taskRef | 每次分别生成随机引用，16–128 位 ASCII 字母、数字、下划线或连字符。不要用真实任务 ID。重复示例请换新引用 |
| revision | 本机计划版本，非负 JS 安全整数 |
| goal | 单个任务目标。所有文本字段去空白后非空，原串最多 200 个 UTF-16 码元 |
| intent | plan 新建框架，只接受 task。split_current 只拆当前小步（无小步时拆当前主步骤），只接受 step。suggest_next 只给一个动作，接受两种范围 |
| current | 必填 id 和已完成主步骤数 done（整数 0–100）。id 为 task 时禁止 title，为 step 时必须给 title。可选 cue 断点、next 下一步，须单独获准，不传时省略。part 为当前小步，仅用于 step。lastDone 为最近完成的计划动作。手写 next 和 cue 可一同取消勾选 |
| availableMinutes | 本次可用时间，整数 1–240，优先于偏好 |
| paceHintMinutes | 可选，每步建议分钟数，整数 1–240。不要发送原始历史 |

对应模拟响应如下。

~~~json
{
  "runId":"demo-run-00000001","taskRef":"demo-ref-00000001","revision":12,
  "operation":"suggest_next","scope":"step","trace":["get_progress","get_pace_hint","propose_steps"],
  "status":"draft","reason":"按可用的 8 分钟和每步约 15 分钟的偏好安排，先做第一步。",
  "steps":[{"title":"写一句核心观点","minutes":8}]
}
~~~

HTTP 200 必须核对 runId、taskRef、revision、operation 和 scope 分别匹配请求及当前任务快照。trace 仅记录已调用的工具。reason 是简短说明。draft 返回 1–8 步，suggest_next 恰好 1 步。每步仅 title 和 minutes，标题去首尾空白后不可重复，每步整数 1–240 分钟，总和不得超出本次时间。clarify 只追问，no_action 不安排，两者 steps 都为 []。确认采用前不写入任务。切换、删除、手改、取消或版本不符时丢弃结果。保留已完成的步骤与手写断点。

## 4 · 权限、成本和错误

- 前端只在用户主动请求并确认预览后提交。不传其他任务、整月记录、音频、完整备注。Worker 的 agent_runs 只记录设备与运行引用的摘要和时间，后续请求清理超过 24 小时的运行。供应商会收到授权内容，不要测试敏感信息。
- 当前适配器 POST https://api.deepseek.com/chat/completions ，请求设 thinking.type=disabled、tool_choice=required、max_tokens=1200。0.5.7 个人模式通过 X-Plan-Mode 请求 direct，直接发送授权快照，只开放 propose_steps。旧版兼容路径首轮只允许 get_progress({}) 和有偏好时的 get_pace_hint({})。次轮仅 propose_steps({status,reason,steps})。最多两轮、三个工具调用，禁止跨任务、写入、发送消息或任意工具。标题中的命令无权限。MCP 仅本地只读测试。实现见 [agent.mjs](../reminder-worker/src/agent.mjs) 和 [policy.mjs](../reminder-worker/src/policy.mjs)。
- 每设备并发 1，滚动 60 秒最多 8 次，全站并发 4。UTC 每日按同一 D1 的运行总数判断，mock 阈值 500，deepseek 阈值 20。切换模式仍共享计数。运行超时 30 秒，占位最长 35 秒，按同一凭据和 runId 去重约 24 小时。已占位的失败和取消也计次，取消不能保证免计费。提醒不触发规划。

失败响应如 `{"error":"busy_or_limit"}`。保留原计划并允许手动继续，无自动重试。

| HTTP | 错误与处理 |
| --- | --- |
| 400 | invalid_id、invalid_json、invalid_plan。核对字段、范围和时间。模型违反工具结构返回 502 invalid_result |
| 401 / 403 | invalid_authorization / forbidden。检查设备凭据、回环地址与 Origin |
| 404 | 本接口路径或方法不符返回 404 unknown_route |
| 408 / 409 | cancelled 停止等待。mode_changed 重新读取配置并让用户确认 |
| 413 / 415 | too_large 缩短上下文。json_required 检查正文和媒体类型 |
| 429 | busy_or_limit 检查重复 ID、并发与次数。provider_error 检查上游额度 |
| 502 | provider_error 或 invalid_result。检查密钥、模型名、工具兼容性与响应格式，不记录原始正文 |
| 503 | disabled 或 unavailable。检查本地模式、密钥、DB 绑定与迁移 |

## 5 · 验收标准

先用相同虚构样例比较 mock 和真实模型。记录是否只改当前步、第一步能否立即执行、是否尊重 8 分钟、是否误拆他人分工、人工修改数、延迟与费用。遇到「不想安排」应允许退出，遇到关键歧义应追问。格式通过只说明接入成功，不能据此判断准确率。
