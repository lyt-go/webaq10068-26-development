# 脚本拦截看板

登记跨域脚本拦截规则，核对启用前后的请求过滤及安全风险处置。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 拦截规则 | `filtr` | 拦截规则 | 规则名称、匹配模式、生效范围 |
| 跨域白名单 | `domain` | 跨域白名单 | 域名、通配范围、协议限制 |
| 脚本标签 | `script` | 脚本标签 | 标签来源、脚本摘要、哈希校验、核验结果、发布状态 |
| CSP策略 | `csp` | CSP策略 | 策略名称、允许来源、报告端点 |
| 违规事件 | `violation` | 违规事件 | 受侵资源、违规类型、发生时刻 |
| 注入检测 | `inject` | 注入检测 | 检测规则、目标元素、检测时刻 |
| 沙箱隔离 | `sandbox` | 沙箱隔离 | 隔离标识、宿主页面、隔离等级 |
| 内嵌框架 | `iframe` | 内嵌框架 | 框架来源、权限声明、嵌套深度 |
| Cookie策略 | `cookie` | Cookie策略 | 站点范围、跨站行为、安全标记 |
| 重定向链 | `redirect` | 重定向链 | 起始URL、跳转次数、最终目标 |
| 表单提交 | `form` | 表单提交 | 表单编号、提交目标、字段加密 |
| 存储审计 | `storage` | 存储审计 | 存储类型、键名列表、数据体积 |
| Worker审查 | `worker` | Worker审查 | Worker脚本、消息端口、终止条件 |
| eval追踪 | `eval` | eval追踪 | 调用来源、参数预览、异常处理 |
| 导航策略 | `nav` | 导航策略 | 目标URL、打开方式、来源验证 |
| 协议检查 | `protoc` | 协议检查 | 请求URL、协议版本、证书链 |
| 资源哈希 | `hash` | 资源哈希 | 资源路径、算法名称、哈希数值、核验结果 |
| 污点汇集 | `sink` | 污点汇集 | 汇点路径、来源分支、流经标记 |

## 自有发布资料核验

脚本标签与资源哈希两个模块在每行提供「打开核验」入口。核验只做只读字节处理，不执行文件：

1. 以 `fetch(path, { cache: 'no-store' })` 禁缓存打开标签来源指向的实际资源；
2. 用 Web Crypto 对实际字节计算 SHA-256 / SHA-384 摘要，与脚本标签登记值及资源哈希里
   同路径的全部声明逐条比对，登记摘要与实际摘要同时留痕在 `script-guard-desk:verify-log`；
3. 现行发布要求采用 SHA-384。每条脚本标签可选择生效规则，规则与每次结论都写进核验日志：
   - **认可现行（recognize，默认）**：SHA-384 与实际一致即可确认并开放领取；不一致的历史
     SHA-256 只封存为「待复查」，历史查询不会把它显示为当前内容曾经匹配，也不会拿同名另一
     版本的记录代为确认。
   - **暂停（hold）**：只要存在不一致的历史声明就把这笔发布置为「已暂停」，接班人按原编号
     领取会被拒绝；须先到资源哈希核对历史声明、更正登记并「补办确认」，再回脚本标签重新
     确认才能领取。
4. 「领取发布物」会再次禁缓存拉取实际文件复核 SHA-384，确保接班人取得的具体文件与本次
   核验的实际内容相同；不一致则拒绝发放。

`public/release/` 下提供两份同名不同版本的普通文本样例（现行 `relnote.txt` 与
`archive/relnote.txt`），各自登记独立的 SHA-256 / SHA-384 声明，互不串用。

核验弹窗与取字节、算摘要的代码按需分块加载，不进入首屏可搜索路径的 JS；生产构建关闭了
Chromium 原生支持的 modulepreload polyfill。脚本标签页首次可以搜索前实际传输的 gzip JS
控制在 47500 B 以内，由 `tests/budget-check.mjs` 在真实 Chromium 网络层计量。

## 端到端测试

```bash
make test        # 先生产构建，再跑两个 Playwright 套件
node tests/e2e-verify.mjs     # 两种规则、历史封存、领取复核、纠偏补办、同名版本独立
node tests/budget-check.mjs   # 禁缓存 gzip 首开 JS 预算、420 条登记、失败留痕可查
```

测试通过全局 Playwright 驱动 Chromium（浏览器路径取 `PLAYWRIGHT_BROWSERS_PATH`），
不改前端依赖；本地静态服务器以 `Content-Encoding: gzip` 与 `Cache-Control: no-store`
提供 `dist/` 产物。

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，普通读写统一走
  `frontend/src/api/local-service.ts`；核验动作走
  `frontend/src/api/verify-actions.ts`（惰性加载 `src/domain/*-verify.ts`）。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据由
  `frontend/src/data/seed.ts` 紧凑生成（18 个模块各 23 条原登记，共 420 条）。
- 通用状态机与脚本标签的字段校验在 `frontend/src/domain/index.ts`，共享页面不写业务判断。
- 核验日志与规则模式分别持久化在 `script-guard-desk:verify-log`、
  `script-guard-desk:verify-rule`，与业务登记 `script-guard-desk:entries` 分开存放。
- 想回到初始数据：清掉浏览器里 `script-guard-desk:` 开头的本地存储项，或调用
  `resetModule(模块)`。
