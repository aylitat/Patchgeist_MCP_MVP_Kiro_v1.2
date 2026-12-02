# T09 回归、安全与参赛检查

检查日期：2026-12-02。检查对象：仓库最新提交 `089d4c1`（`feat(ui): add echo component library expansions and empty states`）。检查时工作区无未提交改动。

本报告分五部分：回归测试、安全与依赖、许可证、可复现性、Kiroween 2026 参赛条件。每项标明结论、证据和未完成项。

## 1. 回归测试

| 检查 | 命令 | 结果 |
|---|---|---|
| 服务与 MCP 测试 | `npm test` | 通过。130 项，0 失败、0 跳过、0 取消，耗时约 1.7 秒。日志在 `.tmp/t09-test.log`（不入库） |
| 服务端类型检查 | `npm run typecheck` | 通过，退出码 0 |
| 管理界面类型检查 | `tsc -p web/tsconfig.json --noEmit` | 通过（12-02 最新一轮） |
| 管理界面构建 | `vite build --config web/vite.config.ts` | 通过，产物 `dist-web/` |
| Echo 静态检查 | `echo-ui-cli check`（登录页与首页） | 上一轮为 3 处有意保留的语义色（`#86efac`、`#f87171`、`#fecaca`）。Card、Item 改动后未重跑，列为待办 |

未覆盖：登录后的管理界面只做了截图检查，没有自动化 UI 测试。

## 2. 安全检查

### 2.1 密钥与敏感文件

- 扫描范围：`git ls-files` 列出的 174 个文本类文件（排除图片、字体、压缩包、JSON 和 SQLite）。
- 扫描模式：管理令牌前缀、常见 API 密钥与访问密钥格式、私钥头。结果：0 处命中。
- `.env` 未被跟踪。`.gitignore` 排除 `.env`、`.env.*`（保留 `.env.example`）、`*.sqlite`、`*.db`。仓库中没有跟踪的数据库文件。
- 局限：模式扫描不能证明没有其他形式的秘密。提交前需要人工检查 `docs/evidence/` 中的 JSON 与日志。

### 2.2 依赖漏洞（`npm audit --omit=dev`）

| 项目 | 结果 |
|---|---|
| 根目录 | 1 个 critical：`cross-spawn` 7.0.0–7.0.6，Windows 上启动 `.bat` 文件时存在命令注入（GHSA-ghv9-86vm-4v8m）。引入路径：`@modelcontextprotocol/client@2.4.0` → `cross-spawn@7.0.6` |
| `web/` | 0 个漏洞 |

处理结果（2026-12-02）：根 `package.json` 增加 `overrides`，`cross-spawn` 固定到 `^7.1.2`。`npm ls` 显示生产依赖树中为 `cross-spawn@7.1.2`；`npm audit --omit=dev` 结果为 0 个漏洞；`npm test` 通过。`cross-spawn@7.0.7` 在 npm 上不存在，因此没有使用它。

### 2.3 攻击面自查（静态）

- 管理 API 使用 `Authorization: Bearer`，令牌以 SHA-256 摘要比较。
- MCP 业务调用通过服务端认证的 Actor 执行，不信任输入中的 `actor_id`、`role`（见 `.kiro/steering/security.md`）。
- Handoff 在事务中重新指派 Owner 并递增 `assignment_version`，旧 Owner 的提交被拒绝（T03、T04 证据覆盖）。

以上是静态检查，没有做渗透测试。

## 3. 许可证

### 3.1 项目许可

- 根目录 `LICENSE`：MIT。
- 依赖许可以 `node_modules/*/package.json` 的 `license` 字段为准：

| 来源 | 依赖 | 许可 |
|---|---|---|
| 根 | `@modelcontextprotocol/client`、`@modelcontextprotocol/server` 2.4.0 | Apache-2.0 |
| 根 | `zod` 4.6.7、`react`/`react-dom` 19.3.1、`vite` 8.3.8、`@vitejs/plugin-react` 6.3.0、`@types/*` | MIT |
| 根 | `typescript` 6.0.3 | Apache-2.0 |
| web | `echo-ui-core` 0.3.0、`echo-ui-cli` 0.3.3、`@base-ui/react` 1.9.0 | MIT |
| web | `gsap` 3.15.1 | GSAP Standard "no charge" 许可，不是 OSI 许可证 |
| 复制入库 | `web/src/components/echo/*` | Echo CLI 复制，来自 MIT 许可的 echo-ui-core |
| 复制入库 | `.kiro/skills/oil-ui-main/` | MIT，版权 2026 oil-oil，随目录保留 `LICENSE` |

### 3.2 需要处理的两点

1. **gsap**：已核对 GSAP 标准许可（gsap.com/standard-license，2025-05-30 修订）。许可禁止的只是把 GSAP 用于与 Webflow 竞争的、无代码可视化动画构建工具。本项目是 Web 管理界面，不属于禁止用途，并允许商业与开源使用。需要保留 GSAP 的版权与许可声明。
2. **oil-ui 技能**：MIT，需要在 README 中注明来源。

## 4. 可复现性

| 项目 | 结果 |
|---|---|
| 锁文件 | `package-lock.json`、`web/package-lock.json`、`web/echo-lock.json` 均已入库 |
| Node 版本 | 24（使用 `node:sqlite`）。需要核对 `package.json` 的 `engines` 字段 |
| 构建 | 本报告中已成功执行 `npm test`、类型检查和 `vite build` |
| 干净克隆 | 未执行。待办：在新目录运行 `npm ci` 与 `npm test` |
| 演示数据 | `scripts/e2e-demo.mjs` 可重复运行，报告见 `docs/evidence/T08-e2e-report.md` |

## 5. Kiroween 2026 参赛条件（按官方规则原文核对）

### 5.1 来源与关键日期

官方规则页 `https://kiroween.devpost.com/rules` 于 2026-12-02 通过 Chrome 读取，规则页标注更新于 2026-11-16。

- 注册期：2026-10-13 至 2026-12-04 太平洋时间 14:00。
- 提交期：2026-10-30 至 2026-12-04 太平洋时间 14:00。**不接受延期，逾期提交不予接受。** 北京时间为 12 月 5 日 06:00。
- 评审期：2026-12-16 至 2027-01-29。

### 5.2 逐条核对

| 规则要求 | 本项目状态 |
|---|---|
| 项目必须是提交期开始后新建的（规则：Projects must be newly created ... after the start of the Hackathon Submission Period） | 仓库初始提交 `5600067` 为 2026-11-16，满足。已确认：项目是纯新建，没有迁移代码；“v1.1”只是文档中的版本号，不是代码，因此没有需要披露的预先存在代码 |
| 使用 Kiro 构建（IDE、CLI、Web 或 Crew），使用不足会被取消资格 | 有 `.kiro/specs/`、`.kiro/steering/`、`.kiro/dev-log/`。**未配置 `.kiro/hooks/`**。自定义 agent 的使用情况需要确认 |
| 提供可运行应用的 URL；私有应用需提供登录凭据和测试说明 | **未满足。** 管理界面只在本机 `127.0.0.1:7820` 运行，评委无法访问。需要部署一个公开可测的版本，或提供可复现的测试构建与种子数据说明 |
| 评委可在评审结束前免费测试项目 | 同上，未满足 |
| 文字描述（features and functionality） | 未撰写 |
| 演示视频：少于 3 分钟；展示项目在目标设备上运行；上传 YouTube 且公开；不含第三方商标和未授权音乐 | 未制作 |
| 公开的 GitHub 仓库（不是 GitLab 或 Bitbucket），含开源许可文件，许可在仓库 About 区可见 | MIT 许可文件已有。**待确认：** 仓库是否公开，About 区是否显示许可 |
| `/.kiro` 目录位于仓库根目录，且不得加入 `.gitignore` | 满足。`.gitignore` 中注明“不忽略 .kiro/”，`.kiro/` 已入库 |
| 声明类别与奖项类别 | 未决定。候选：Costume Contest（规则要求“有恐怖感、打磨过的界面，并加入万圣节元素”，与当前 Halloween 管理界面相符） |
| 使用 Kiro 的说明（write-up），需覆盖 IDE/CLI/Web/Crew、自定义 agent、hooks、spec 驱动、steering、MCP、属性测试（PBT）、Kiro powers | 未撰写。已知缺口：无 hooks；PBT 是否使用需要核对（当前测试为 `node:test` 与真实 SDK 客户端） |
| 第三方 SDK、API、数据须获授权并遵守其条款 | 见第 3 节的 gsap 问题 |
| 提交材料须为英文，或附英文译文（视频、描述、write-up、测试说明） | **未满足。** 项目文档、界面和 UI 文案以中文为主。视频旁白、字幕、描述和 write-up 需要英文版本 |
| 作品须为原创，不得由赞助方或主办方资助 | 未发现资助。需要你确认 |
| 评审标准：先通过/不通过（是否合理应用 Kiro 与主题），再按影响力、技术实现、设计、创意、演示各 10 分评分 | 评审时需要重点展示设计与 Kiro 的使用深度 |

### 5.3 可选奖项

- 最佳学生项目：需要学生身份证明，取决于你是否符合条件。
- 博客与社交奖：可选，需要在提交期内发布，并包含 `#KiroweenHackathon26` 标签（社交帖）或声明“作为 Kiroween 2026 的一部分撰写”（博客）。

## 6. 开发证明的缺口

- `.kiro/dev-log/` 的 8 份日志写于 2026-11-16 和 2026-11-23，覆盖 T00–T08。
- 2026-11-30 至 12-02 的管理界面改造（提交 `d544457` 至 `089d4c1`）没有日志，只有提交信息。这部分属于 Kiro 开发过程，应补写日志。
- `tasks.md` 中 T00、T01、T03、T06、T07 仍是未勾选或部分完成，与“Wave 0–2 已完成”的说法不一致，需要你确认后再更新。

## 7. 未完成清单（按截止前的优先级）

1. **可访问的测试版本**：部署公开可测的版本，或提供可复现的测试构建和种子数据说明。这是规则的硬性要求。
2. **英文材料**：视频旁白、字幕、项目描述、write-up 和测试说明的英文版本。
3. **演示视频**：少于 3 分钟，YouTube 公开，展示端到端流程，不含未授权的商标或音乐。
4. **write-up**：覆盖规则列出的 Kiro 功能，并按 `docs/evidence/R08.2-demo-labeling-plan.md` 标注模拟数据。
5. **B 层真实测试**：执行 `docs/IDE_TEST_PROCEDURE.md`，写入证据。
6. **仓库公开与许可显示**：确认仓库公开，About 区显示 MIT。
7. **披露预先存在的代码**：已确认无需披露（纯新建，v1.1 为文档版本号）。
8. **类别选择**：建议 Costume Contest，由你决定。
9. **安全与依赖**：修复 `cross-spawn`（`overrides` 到 `^7.1.2`），核对 gsap 条款，重跑 `npm test` 与 `npm audit`。
10. **可复现性**：在干净目录执行 `npm ci` 与 `npm test`。
11. **开发日志**：补写 11-30 至 12-02 的界面改造日志。
12. **hooks 与 PBT**：如果要在 write-up 中强调，需要补做；否则如实写明未使用。

## 8. 本轮处理结果（2026-12-02）

| 项目 | 状态 |
|---|---|
| 公开只读版（GitHub Pages） | 已构建（`npm run build:demo`，数据来自 `scripts/e2e-demo.mjs` 的模拟运行，经 `scripts/export-demo-snapshot.mjs` 导出为 `web/public/demo/snapshot.json`）。本地静态服务中登录后首页可正常显示，横幅标注“公开演示，只读”。工作流 `.github/workflows/pages.yml` 已写好。**待办：** 推送仓库，并在 Settings > Pages 把 Source 设为 GitHub Actions |
| 可部署发布包（GitHub Release） | `.github/workflows/release.yml` 在 `v*` 标签上运行测试、构建并发布 `.tar.gz`、`.zip` 与 `SHA256SUMS.txt`。本地按同样步骤组装包（生产依赖、`dist`、`dist-web`），启动后未授权请求返回 401，带令牌返回 200，界面返回 200。**待办：** 推送标签 |
| 英文材料 | `docs/submission/PROJECT_DESCRIPTION.md`、`KIRO_WRITEUP.md`、`VIDEO_BRIEF.md`、`TESTING_FOR_JUDGES.md` 已完成 |
| 视频 | 制作要求与脚本见 `VIDEO_BRIEF.md`。视频本身尚未录制 |
| 依赖漏洞 | `cross-spawn` 固定到 7.1.2，审计 0 个漏洞 |
| 属性测试（PBT） | 新增 `test/t12-properties.test.ts`（fast-check，MIT），检查所有权闸门。`npm test`：132 项通过，0 失败 |
| Kiro hook | 新增 `.kiro/hooks/typecheck-web-on-save.kiro.hook`。格式按 Kiro 配置约定编写，**待办：** 在 Kiro 的 Hooks 面板确认能被识别 |
| Echo 静态检查 | 登录页：无问题。演示版登录后首页：剩余 2 项为状态条的红、绿语义色，属于 `DESIGN_SYSTEM.md` 登记的例外 |
| 迁移代码 | 无。v1.1 为文档版本号（已在第 5 节更新） |
| gsap 许可 | 已核对，允许本项目用途（第 3 节更新） |
| 仓库公开与 About 显示 MIT | 待你在 GitHub 上确认 |
| 类别选择 | 待你决定，建议 Costume Contest |
| 视频、write-up 的最终版本 | 待录制后按 `R08.2-demo-labeling-plan.md` 标注 |
