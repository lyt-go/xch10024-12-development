# 野簿 · 现场记录

现场人员用手机离线记录点位观察和位置，回到网络后仍可核对本机留存的日志。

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
| 观察点位 | `site` | 观察点位 | 点位名称、区域名称、路径编号 |
| 步行路线 | `route` | 步行路线 | 起始点位、终止点位、路段长度 |
| 到访记录 | `visit` | 到访记录 | 到访时刻、观察人员、点位名称 |
| 现场气象 | `weather` | 现场气象 | 云量记录、风力等级、观测时刻 |
| 地表记录 | `surface` | 地表记录 | 地表类型、覆盖程度、观测范围 |
| 采样标记 | `sample` | 采样标记 | 样点编号、采样深度、采样方法 |
| 随手笔记 | `note` | 随手笔记 | 记录地点、观察主题、记录人员 |
| 定位记录 | `location` | 定位记录 | 定位时刻、经纬坐标、定位精度 |
| 照片索引 | `photo` | 照片索引 | 拍摄对象、拍摄时刻、来源设备 |
| 手绘草图 | `sketch` | 手绘草图 | 草图名称、绘制范围、绘制时刻 |
| 物种观察 | `species` | 物种观察 | 物种名称、个体数量、活动迹象 |
| 路况异常 | `hazard` | 路况异常 | 道路名称、通行状况、发现时刻 |
| 随行器材 | `gear` | 随行器材 | 器材编号、校准时刻、电量记录 |
| 草稿整理 | `draft` | 草稿整理 | 草稿标题、修改时刻、对应点位 |
| 日志复核 | `review` | 日志复核 | 记录编号、复核人员、修订说明 |
| 行程汇编 | `bundle` | 行程汇编 | 行程名称、覆盖日期、汇编人员 |
| 交付记录 | `exportlog` | 交付记录 | 导出范围、接收人员、交付时刻 |
| 班次交接 | `shift` | 班次交接 | 出发人员、接替人员、交接地点 |

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `field-notebook:entries` 这一项，或调用 `resetModule(模块)`。

## 随行器材：转借与归还链路（gear）

`/gear` 在原有「器材编号 / 校准时刻 / 电量记录」台账与「核对器材」动作之外，
新增了器材实物的**领用 → 临时转借 → 归还请求 → 柜台接办接收 → 办结开凭据 →
回库电量核对 → 重新核对 → 再领用**闭环；`/shift` 班次交接页提供从班次交接记录
直接发出归还请求的入口和「仍在外器材」清单。

- 领域规则集中在 `frontend/src/domain/gear-flow.ts`（纯函数状态机，不依赖 Vue），
  持久化在 `field-notebook:gear-flow-v1`（`frontend/src/data/gear-flow-store.ts`），
  页面入口为 `frontend/src/components/GearFlowPanel.vue` 与
  `frontend/src/components/ShiftGearPanel.vue`，服务封装在
  `frontend/src/api/gear-flow-service.ts`（浏览器控制台暴露 `window.gearFlow`）。
- 关键规则：
  - 归还申请登记后、柜台实际接收实物前，器材库存保持「在外 / 归还待接件」，不会变成可领。
  - 同一台器材同一时间只有一笔进行中的归还；改由他人办理时沿原请求继续，不另开归还。
  - 原归还已由柜台接办时确认转借：转借落为「未生效」去向，由原领用人（甲）办结，
    乙拿不到归还凭据；归还尚未接办且转借已实际生效时，转借接收人（乙）接手同一笔归还并办结。
  - 一笔归还只生成一张归还凭据（`RCP-<编号>-<n>`），重复办结被拒绝。
  - 回库电量只剩一格时归还仍可成功，但器材转为「待重新核对」，下一班不能直接领用；
    重新核对结论合格后才允许开具新的领用凭据。
  - 班次交接确认（接替班次开始）不改动器材与归还状态，仍在外器材在班次页持续可见。
  - 在 `/gear?serial=T8`（或页内搜索框输入编号）可查到相互关联的原领用、转借、
    归还与最后归还结果时间线，以及未办完的转借应到哪条记录继续核对。
- 页面右上角「载入 T8 冲突现场」可一键播种需求中的对峙场景
  （甲已领用 T8、转借申请 TR-T8-1 待确认、班次页发出的归还 RT-T8-1 待接件），
  「重置 T8 剧情」回到甲领用的基础状态。


## 工作台使用

移动入口 /desk/index.html。使用 HTTPS 或 localhost 首次在线打开。草稿存于 localStorage，确认的日志存于 IndexedDB。支持定位、离线重开及 JSON 导出，数据按设备及站点保留。
