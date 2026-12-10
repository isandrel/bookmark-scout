# 会话分析记录

本文件集中记录本项目的详细分析、实现说明、验证结果与待办。聊天框只保留精简说明。

## 会话约定

- 创建日期：2026-12-02
- 用户要求：后续所有回复的详细内容写入本文件，聊天框只给简短说明并指向这里。
- 该文件位于 `docs/analysis/assistant-log.md`，项目级偏好已保存。

## 当前任务

把弹窗/侧边栏中“要保存的页面：”这一行从只读文字改成可编辑输入框：默认填充逻辑保持与当前页面标题一致，但允许用户手动修改，保存书签时使用修改后的标题。

## 现状分析

- 目标界面是 `PopupPage` 的 `currentPage` 区段，由 `CurrentPageLine.tsx` 渲染。当前第一行是只读文字：`useCurrentPage()` 读取当前标签页标题，调用 `t('newcomer_pageToSave', page.title)`，外层 `p[data-testid="current-page-line"]` 带 `FilePlus` 图标和 `border-b`。
- 第二行“已保存在 …”由当前 URL 反查书签路径，逻辑不变。
- 保存入口在 `PopupPage.tsx`：`saveCurrentPage(folderId)` → `handleSaveToFolder(folderId)` → store 的 `addBookmarkToFolder(folderId)`。store 内部再次 `getCurrentTab()`，并用 `tab.title || t('popup_untitled')` 作为书签标题，同时用该标题拼接 toast 文案。
- AI 建议的新建文件夹路径走 `createRecommendedFolderBookmark(recommendation, currentTabInfo, folders)`，也需要使用用户改过的标题，否则同一弹窗里不同保存入口会产生不一致的标题。
- 相关测试：`newcomer-copy.spec.ts` 断言第一行的完整文字；`journey-popup-save.spec.ts` 断言通过搜索框保存后的书签标题等于当前页标题；`popup-open-stability.spec.ts` 只观察该行位置，结构保持不变即可。

## 实现记录

- `apps/extension/src/components/bookmark/CurrentPageLine.tsx`：组件改为接收 `page`、`title`、`onTitleChange`。第一行保留 `FilePlus` 图标和固定前缀 `newcomer_pageToSaveLabel`，标题变为透明内嵌 `input[data-testid="current-page-title-input"]`；悬停/聚焦时显示铅笔图标。输入框的 `onKeyDown` 停止冒泡，避免 `/` 等弹窗快捷键抢焦点。第二行“已保存在”逻辑不变。
- `apps/extension/src/components/page/PopupPage.tsx`：调用 `useCurrentPage()`，新增 `customPageTitle` 草稿；当 `currentPage.title` 或 `currentPage.url` 变化时清空草稿，使新页面恢复默认标题。`saveTitle = customPageTitle ?? currentPage.title ?? ''` 传给 `CurrentPageLine`，并作为 `handleSaveToFolder` 的默认标题覆盖值。AI 建议面板、新建文件夹预览与 `createRecommendedFolderBookmark` 也使用同一个标题，避免不同保存入口标题不一致。
- `apps/extension/src/stores/bookmark-store.ts`：`addBookmarkToFolder(folderId, titleOverride?)` 支持标题覆盖；`titleOverride?.trim() || tab.title || t('popup_untitled')` 作为最终书签标题，toast 文案也使用同一个标题。
- `apps/extension/public/_locales/*/messages.json`：12 种语言新增 `newcomer_pageToSaveLabel`（中文：`要保存的页面：`）。
- `apps/extension/DESIGN.md`：弹窗布局段落说明该行标题可编辑并随书签保存。
- 测试：`newcomer-copy.spec.ts` 改为检查前缀 + 输入框默认值；`journey-popup-save.spec.ts` 改为先改标题再保存，断言书签标题是用户改过的值。

## 验证记录

- 12 个 `messages.json` 通过 JSON 解析，且都包含 `newcomer_pageToSaveLabel`。
- `git diff --check` 通过。
- 修改过的 TS/测试文件没有新增超长行（`PopupPage.tsx:254` 的 101 字符行是既有内容）。
- 未运行 `nx run extension:lint` / `typecheck` / E2E：当前环境没有 `bun` 与 `node_modules`。

## 待办与风险

- 需在完整 Bun 环境执行 lint、typecheck、Chrome 构建和 `journey-popup-save` / `newcomer-copy` E2E。
- 标题覆盖只作用于弹窗/侧边栏的可见保存路径；快捷键快速保存不由这个输入框影响，这是刻意的。
- 用户清空输入框时回退到当前标签页标题，而不是保存空标题。

## 追问：向下拖拽是否有限制

- 是的，向下拖高度有上限。当前配置在 `apps/extension/config/settings/appearance.toml:36-37`：宽度 300–800px、高度 300–600px，默认 400×500，步进 50px。
- 浏览器工具栏弹窗本身有尺寸上限，Chrome/Edge 通常是 800×600；`use-popup-size.ts` 的 `clampPopupSize()` 在拖动时会把值钳制到这两个范围，并按整数像素四舍五入，所以拖到底就是 600px 高，再往外拖不会继续变大。
- 键盘 `End` 也会直接到 800×600，`Home` 回到 300×300；方向键每次 50px。
- Firefox 理论上可允许更大的弹窗，但本项目所有浏览器共用这套配置，保持一致，因此同样限制在 600px 高。
- 如果确实需要更高的列表区域，可以改用侧边栏（铺满浏览器侧边面板）或书签管理器页面；工具栏弹窗无法绕过浏览器上限。

### 2026-12-02 追问：能否把高度调到“不超过屏幕”

- 结论：**工具栏 action popup 不能**。浏览器对 action popup 有硬性尺寸上限，Chromium 系为 800×600，Firefox 也是 800×600；浏览器先测量 HTML 内容，再在这个上限内绘制弹窗，没有 JS/CSS API 能把它放大到屏幕高度。`chrome.windows` 调整的是浏览器窗口，不是 action popup。
- 参考：
  - https://extension.js.org/zh-Hans/docs/implementation-guide/popup-sizing （Chromium 与 Firefox 都是 800×600 硬上限，内容超出只出滚动条）
  - https://bugzilla.mozilla.org/show_bug.cgi?id=1545886 （Firefox 用户提出放大 WebExtension popup 的诉求，被关闭为重复需求）
  - https://addons.mozilla.org/firefox/addon/chrome-tab-search （Firefox 附加组件页明确说明 popup 限 800×600）
- 当前实现已经把设置上限压在浏览器上限内：`appearance.toml` 高 300–600、宽 300–800，`clampPopupSize()` 再钳制一次。把配置改成屏幕高度只会得到“设置写 1200、实际弹窗仍 600px”的不一致。
- 可行替代方案：
  1. **侧边栏**：`sidepanel.html` 复用 `PopupPage`，铺满侧边面板，高度随浏览器窗口，用户还能拖侧栏宽度；无需新增页面。
  2. **独立扩展窗口 / 新标签页**：在弹窗里加一个“放大”按钮，用 `browser.windows.create({ url: 'popup.html', height: <屏幕可用高度> })` 或 `browser.tabs.create({ url: 'popup.html' })` 打开同一个界面；这样可以按屏幕尺寸设置高度，但它不再是工具栏弹窗，关闭行为和焦点行为不同。
  3. **书签管理器**：已有完整高度页面，但不是快速保存弹窗。
- 已向用户说明限制并等待选择：要“侧边栏/管理器”路线，还是新增“在大窗口打开”入口。

### “大窗口入口”具体是什么

- 不是把工具栏弹窗撑大，而是在现有弹窗搜索框右侧加一个小按钮（例如 `Maximize2` 图标，`aria-label` 为“在大窗口打开”/ `Open in large window`），点击后打开**同一个** `PopupPage` UI，但承载界面换成可接近屏幕高度的扩展窗口或标签页。
- 两种承载方式：
  1. **独立扩展窗口（推荐）**：调用 `browser.windows.create({ url: browser.runtime.getURL('popup.html?surface=window'), type: 'popup', width, height })`。高度取 `window.screen.availHeight` 减去配置的外边距，宽度取当前弹窗宽度或配置的默认值。它仍集中在自己的小窗口里，行为接近原弹窗，可以通过 `browser.windows.update()` 随拖拽调整尺寸。
  2. **新标签页**：调用 `browser.tabs.create({ url: browser.runtime.getURL('popup.html') })`，直接占满整个标签页区域，实现最简单、高度天然接近屏幕，但外观和普通网页一样，且关闭行为不同。
- 需要一起处理的细节：
  - 给大窗口传 `?surface=window`，页面里据此隐藏/改造现有的 `PopupResizeHandle`：普通工具栏弹窗继续用 CSS 变量预览；独立窗口改为调用 `browser.windows.update()` 改变真实窗口尺寸。
  - 尺寸默认值、边距、上限不能写死在 `src/`，应放 `config/ui/` 并由 `readConfig` 校验；沿用现有的 `popupWidth/popupHeight` 作为宽度/初始高度。
  - 入口按钮需要 12 种语言文案，并在 `DESIGN.md` 的搜索行说明。
  - E2E 覆盖按钮打开新页面/窗口、标题编辑和保存仍可用；由于 Playwright 对扩展窗口的捕获方式不同，标签页方案更容易测试。
- 该入口不改变点击工具栏图标的默认行为；用户仍可继续用 600px 小弹窗，只是多一个“放大”选择。

### 再次确认：高度上限就是 600px

- 是的。工具栏扩展弹窗（action popup）的浏览器硬上限是 **800×600**，高度最多 600px；本项目 `config/settings/appearance.toml:37` 也把 `popupHeight` 配成 `min=300, max=600, default=500`，拖动时 `clampPopupSize()` 会再次钳制。
- 宽度同理最多 800px。这个限制来自浏览器本身，不是本项目代码刻意限制得比浏览器更严；改配置项只能降低上限，不能突破浏览器上限。
- 只有换成侧边栏、独立扩展窗口或标签页，才能超过 600px 高度。

## 新需求：在弹窗加“切换侧边栏”选项，侧边栏保存后自动关闭

### 调研

- 项目已经有 `sidepanel.html` 入口，复用同一个 `PopupPage`；`sidePanel` 权限已在 Chrome/Edge 清单里声明（Firefox 没有此 API，需要运行时隐藏按钮）。
- `browser.sidePanel.open()` 必须来自用户手势；弹窗搜索框按钮点击满足要求。打开时用 `tabId` 走标签页专用面板，便于之后用 `browser.sidePanel.close({ tabId })` 精确关闭。
- `sidePanel.close()` 是 Chrome 141+ API；旧版本没有该 API 时回退到 `window.close()`，并捕获错误记录日志，不影响保存结果。
- 搜索框右侧按钮不是硬编码进 JSX：现有 `POPUP_TOOLBAR_BUTTONS` + `config/settings/appearance.toml` 的 `toolbar_buttons` 决定顺序和显隐，新按钮应作为新 id 加入，保持可定制和低宽度自动堆叠行为。

### 实现计划

1. `popup-layout.ts` 新增 `openSidePanel` 按钮 id 和 Options 标签键；`appearance.toml` 默认显示。
2. `BookmarkSearch` 接受 `onOpenSidePanel`，渲染 `PanelRight` 图标按钮；仅在回调存在且 `browser.sidePanel?.open` 可用时显示。
3. `PopupPage` 提供打开回调：取当前标签页 → `browser.sidePanel.open({ tabId })` → `window.close()`；错误用新文案 toast。
4. `PopupPage` 识别当前是否为 `sidepanel.html`，保存成功后调用 `browser.sidePanel.close({ tabId })`（或 `window.close()` 回退）；普通按钮保存、搜索框 Enter 保存、树行保存和 AI 新建文件夹保存都走同一路径。
5. 12 种语言新增 `popup_openSidePanel` 与 `popup_openSidePanelFailed`；`DESIGN.md` 更新搜索行说明；E2E 覆盖按钮可见性和侧边栏不显示该按钮。

### 实际改动

- `src/lib/popup-layout.ts`：`POPUP_TOOLBAR_BUTTONS` 增加 `openSidePanel`，Options 标签键指向 `popup_openSidePanel`。
- `config/settings/appearance.toml`：默认 `toolbar_buttons` 增加 `openSidePanel`；注释说明它只在有 Side Panel API 的浏览器显示。因为 `shown-ids.ts` 会把“存储列表未命名的新 id”按配置位置插入，此前自定义过按钮顺序的用户也会看到这个新按钮，除非手动隐藏。
- `src/components/bookmark/BookmarkSearch.tsx`：新增可选 `onOpenSidePanel`，按工具栏按钮注册表渲染 `PanelRight` 图标按钮（`data-testid="popup-open-side-panel"`）。只有回调存在且 `browser.sidePanel?.open` 可用时显示，因此 Firefox 自动隐藏。
- `src/components/page/PopupPage.tsx`：
  - `isSidePanel` 由 `window.location.pathname.endsWith('/sidepanel.html')` 判断；打开侧栏的回调只在弹窗传入。
  - 打开流程：取当前标签页 → `browser.sidePanel.open({ tabId })` → `window.close()`；失败时 toast `popup_openSidePanelFailed`。
  - 保存成功（普通保存、Enter 保存到匹配文件夹、树行保存、AI 新建文件夹成功或重复）后调用 `closeSidePanelAfterSave()`；仅在侧栏页面生效，优先 `sidePanel.close({ tabId })`，不可用时回退 `window.close()`，关闭失败只记日志，不影响保存 toast。
  - 修正过一次声明顺序问题：`handleSaveToFolder` 的依赖数组不能先于 `closeSidePanelAfterSave` 的 `const` 初始化引用它，否则渲染阶段会触发 TDZ 错误；现在关闭回调定义在保存回调之前。
  - 为 `sidePanel.close()` 增加 `SidePanelClose` 类型封装并经由 `getSidePanelClose()` 读取；该 API 晚于项目所依赖的 WXT 浏览器类型，直接访问可能在 typecheck 下报错。
- `public/_locales/*/messages.json`：12 种语言均新增 `popup_openSidePanel` 和 `popup_openSidePanelFailed`。
- `DESIGN.md`：侧栏说明改为“保存成功后 toast 出现后关闭”，搜索行组件说明增加 `PanelRight` 按钮及其浏览器限制。
- `tests/e2e/popup-layout.spec.ts`：新增两个 E2E：弹窗显示并能点击“打开侧边栏”，侧栏自身隐藏该按钮；侧栏保存成功后触发一次关闭（`sidePanel.close` 或 `window.close` 回退都算满足契约）。测试用 init script 拦截 `chrome.sidePanel.open/close` 与 `window.close`，避免真的关闭测试页或侧栏。

### 离线验证

- `git diff --check`：通过；只有 `docs/analysis/assistant-log.md` 的 LF/CRLF 提示。
- 12 个 `messages.json` 均可用 `JSON.parse` 解析，并包含 `popup_openSidePanel`、`popup_openSidePanelFailed`、`newcomer_pageToSaveLabel`。
- 新增 TS/E2E 代码行均不超过 100 字符；仓库原有的长行未改动。
- `node --experimental-strip-types --check` 对 `popup-layout.ts` 与 `popup-layout.spec.ts` 的语法抽查通过。
- 环境无 `bun`、无 `node_modules`，因此 `nx run extension:lint`、typecheck、build 和 Playwright E2E 尚未运行；这不是实现失败，只是缺少依赖。

### 仍需真机/依赖环境验证

1. `bun install` 后执行 `bunx nx run extension:lint`、`bunx nx run extension:typecheck`、`bunx nx run extension:build:chrome`。
2. 在 Chrome/Edge 中点击弹窗的 `PanelRight` 按钮，确认侧栏打开且弹窗关闭；在 Firefox 中确认按钮不显示。
3. 在侧栏保存一个书签，确认书签写入成功、toast 可见，且侧栏随后关闭；在旧版 Chromium 上确认 `window.close()` 回退行为。
4. 若 `sidePanel.close()` 在目标 Chrome 版本不可用，考虑把 `browser.sidePanel.close` 的兼容封装抽成可单测工具，避免依赖 E2E 的回退分支推断。

### 追问：设置在哪里切换

- 用户问“设置在哪里切换”。这里的“切换”不是一个全局默认模式开关，而是弹窗搜索框右侧的可配置按钮；Options 控制的是这个按钮是否显示及顺序。
- 路径：扩展 Options → **外观** → **弹出窗口** → **工具栏按钮**。列表里勾选 **打开侧边栏** 即显示按钮，取消勾选即隐藏，可拖动排序；该项默认勾选。
- 实际使用：在弹窗里点搜索框右侧的 `PanelRight`「打开侧边栏」按钮，会打开当前标签页的侧边栏并关闭弹窗。侧边栏里没有“切回弹窗”的按钮，浏览器自己的侧边栏关闭按钮即可退出。
- 实现依据：`PopupLayoutPanel` 的 `setting="popupToolbarButtons"` 列表使用 `POPUP_TOOLBAR_BUTTON_LABEL_KEYS` 渲染标签；`openSidePanel` 对应 `popup_openSidePanel`（中文“打开侧边栏”）。Firefox 无 Side Panel API，即使设置里勾选，按钮也不会渲染。

### 追问：按钮放在弹窗哪里最好，要能随时切换

- 用户接着问“把这个选项添加到弹窗的哪个位置比较好，能随时切换”。
- 结论：放在**顶部搜索工具栏**，也就是现有 `PanelRight` 所在的那一行。理由：这一行在 `BookmarkSearch` 里，位于可滚动书签树之外，始终固定在弹窗顶部；它本来就是“打开管理器、主题、设置、AI”等跨页面动作的家。放这里不会随树滚动消失，也不会挤占底部 28px 快捷键提示条。
- 浏览器能力确认：`action.openPopup()` 在 Chrome/Edge 88+、Firefox 109+ 可用，且必须在用户手势里调用。因此可以做真正的双向切换，而不是只能单向打开侧边栏。
- 已把单向按钮改成双向：
  - 弹窗：`data-testid="popup-open-side-panel"`，`PanelRight`，标题“打开侧边栏”，点击后 `sidePanel.open({ tabId })` → `window.close()`。
  - 侧边栏：`data-testid="popup-open-popup"`，`PanelLeft`，标题“打开弹窗”，点击后先 `action.openPopup()`（保持用户手势），再 `closeThisSidePanel()`。
  - `closeSidePanelAfterSave` 改名为 `closeThisSidePanel`，保存后与切换回弹窗共用同一个关闭逻辑。
  - `getActionOpenPopup()` 做类型兼容封装，避免 WXT 类型未包含 `openPopup` 时 typecheck 报错。
- 12 种语言新增 `popup_openPopup`（打开弹窗）与 `popup_openPopupFailed`（无法打开弹窗）；写入前确认全部是 UTF-8 无 BOM、CRLF，写回时按原编码/原换行追加，已再次解析校验。
- E2E 更新：`popup-layout.spec.ts` 的 stub 增加 `chrome.action.openPopup` 记录；第一个用例改为验证弹窗→侧边栏→弹窗双向切换；第二个用例仍验证侧边栏保存后关闭，并确认侧边栏显示的是“打开弹窗”按钮。
- `DESIGN.md` 同步改为双向切换说明。
- 仍需在依赖环境跑 lint/typecheck/build/E2E，并在 Chrome/Edge 真机确认从侧边栏点“打开弹窗”时浏览器确实弹出工具栏弹窗。

### 追问：Options 里的“工具栏按钮”设置是否去除

- 用户问“Options → 外观 → 弹出窗口 → 工具栏按钮这个去除了吗”。
- 没有去除。`PopupLayoutPanel` 仍有 `setting="popupToolbarButtons"`；`settings-schema.ts` 仍注册该字段；`popup-layout.ts` 仍有 `openSidePanel` 选项；`BookmarkSearch` 仍读取 `popupToolbarButtons` 决定按钮顺序与显隐。
- 当前语义：这个设置控制顶部双向切换按钮是否出现在工具栏、以及排在什么位置；按钮本身的具体行为（弹窗→侧边栏 / 侧边栏→弹窗）不受它影响。
- 若用户希望按钮固定常驻、完全不再出现在该设置列表里，需要把 `openSidePanel` 从 `POPUP_TOOLBAR_BUTTONS` 与默认配置移除，并在 `BookmarkSearch` 里改为无条件渲染；这属于另一次改动，当前尚未做。

### 新需求：记住切换结果，下次点扩展图标直接打开对应界面

- 用户指出当前切换不会保存，每次点扩展图标总是弹窗，希望“切换后保存，下次按保存的配置显示侧边栏或弹窗”。
- 方案：新增设备级设置 `defaultSurface`（`popup` / `sidePanel`，默认 `popup`），由顶部双向切换按钮写入；后台启动时和设置变化时调用 `browser.sidePanel.setPanelBehavior({ openPanelOnActionClick })`，浏览器会持久化这个行为，所以重启后点扩展图标仍按上次选择打开。
- 具体改动：
  - `config/settings/appearance.toml` 的 `[popup]` 增加 `default_surface = "popup"`。
  - `settings-schema.ts` 增加 `defaultSurfaceSchema` 与 `defaultSurface` 字段，放入 Options → 外观 → 弹出窗口的首项；`storage/registry.ts` 把它列为设备级设置。
  - `background.ts` 增加 `registerDefaultSurface()`：`getSettings()` 初始应用一次，`subscribeToSettings()` 后随设置变化应用；`getSetPanelBehavior()` 做类型兼容封装，浏览器无 `sidePanel` 或该 API 时安全跳过。
  - `PopupPage` 在 `handleOpenSidePanel` 成功后写 `sidePanel`，在 `handleOpenPopup` 成功后写 `popup`；两次都在关闭当前页面前发起保存，`useSetting` 的 `pagehide` 兜底也能覆盖快速关闭。
  - 12 种语言新增 `settings_defaultSurface`、`settings_defaultSurfaceDesc`、`settings_defaultSurfacePopup`、`settings_defaultSurfaceSidePanel`；沿用 UTF-8 无 BOM + CRLF 原格式追加。
  - E2E 在两个切换方向后分别断言 `readSettings(extensionWorker).defaultSurface` 为 `sidePanel` / `popup`；`DESIGN.md` 同步说明。
- 限制：Firefox 没有 sidePanel 权限/API，旧版 Chromium 可能没有 `setPanelBehavior()`；这些浏览器保持点击扩展图标打开弹窗，但用户仍可在支持的浏览器里用顶部按钮切换。设置项本身仍显示，便于在支持的浏览器里手动指定。
- 仍需在依赖环境跑 lint/typecheck/build/E2E，并在 Chrome/Edge 真机验证：切到侧边栏后关闭浏览器重开，点扩展图标应直接打开侧边栏；切回弹窗后同理。

### 修复：切换后扩展图标仍打开弹窗

- 用户实测反馈“在弹窗切换到侧边栏后，不会保存侧边栏模式，下次点扩展图标依然是弹窗”。
- 根因不是设置没写，而是 Chrome/Edge 的优先级：manifest 里有 `action.default_popup` 时，`sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` 不会改变点击行为，弹窗仍然优先；同时 `action.onClicked` 也不会触发。此前只靠 `setPanelBehavior()` 的方案因此无效。
- 修正为后台路由：
  - 后台启动时（`getSettings()`、`runtime.onInstalled`、`runtime.onStartup`）以及设置变化时，用 `action.setPopup()` 应用 `defaultSurface`：弹窗模式设为 `popup.html`，侧边栏模式设为 `''`（禁用弹窗，启用 `action.onClicked`）。
  - 启动时还会显式清除旧版本可能留下的 `setPanelBehavior({ openPanelOnActionClick: true })`，避免它绕过路由。
  - 侧边栏模式下 `action.onClicked` 直接使用点击事件的 `tab.windowId` 调 `sidePanel.open()`，不在前面 `await` 存储读取，保住用户手势。
  - 弹窗模式保持原生弹窗，不需要 `onClicked` 打开。
- 页面侧切换同步做即时生效：
  - 弹窗→侧边栏：`sidePanel.open()` 后立刻 `action.setPopup({ popup: '' })`，再 `await setDefaultSurface('sidePanel')`，最后 `window.close()`；原先“发起保存后立即关闭”可能丢掉设置，现在改为等保存完成。
  - 侧边栏→弹窗：先 `action.setPopup({ popup: 'popup.html' })`，再 `action.openPopup()`，然后 `await setDefaultSurface('popup')`，最后关闭侧边栏。
- E2E stub 增加 `chrome.action.setPopup` 记录，并断言两个方向分别调用 `setPopup('')` 与 `setPopup('popup.html')`；同时保留 `defaultSurface` 的读写断言。
- `DESIGN.md` 改为描述 `action.setPopup()` + `action.onClicked` 路由，不再声称靠 `setPanelBehavior()`。
- 仍需真机确认：切到侧边栏后关闭并重开浏览器，首次点击扩展图标应直接打开侧边栏；切回弹窗后同理。

## 排查：快速保存快捷键有时出现选择保存，有时直接提示已保存位置

- 用户问：“当前扩展设置保存页面标签快捷键时为什么有时候能打开弹窗让选择保存，有时候直接保存了只显示一个信息提示说已经保存在哪里”。
- 结论：这是几套不同机制叠加，不是快捷键设置本身不稳定：
  1. 扩展的 `quick-save` / `ai-quick-save` 快捷键定义就是“快速保存”，不会先弹窗询问文件夹。`runQuickSave()` 直接按 `quickSaveFolderStrategy` 选目标：`best_match`（网页/文件夹名称匹配）、`last_used`（最近使用）、`fixed`（固定文件夹）；AI 快捷键直接采用第一个建议。测试 `tests/unit/quick-save.test.ts:178-254`、`tests/e2e/quick-save.spec.ts:151-186` 断言这种自动落库行为。
  2. 保存前 `saveLocally()` 先 `findExisting(page.url, folders)`。只要该 URL 已经有书签，就不新建书签，而是返回 `status: 'duplicate'`，通知显示 `quickSave_alreadyIn`（中文“已在 <文件夹> 中”），并给出其他文件夹作为“移动到此”的选择；这不是失败，也不是再次保存。测试 `tests/unit/quick-save.test.ts:220-232` 断言“不保存两次，报告原位置”，`tests/e2e/quick-save.spec.ts:118-149` 断言已有书签时仍可移动到别处。
  3. 快速保存结果可能显示在网页内通知，也可能显示在扩展弹窗。`deliver()` 在网页不能注入内容脚本、页面已跳走、或通知被隐藏时把 `delivery` 改成 `popup`，`showInToolbar()` 还会设置 badge/title 并调用 `action.openPopup()`；`QuickSaveResultPanel` 随后在弹窗顶部显示“上次快速保存”和可移动文件夹。测试 `tests/e2e/quick-save.spec.ts:303-352`、`tests/e2e/quick-save-notification.spec.ts:137-173,254-290` 覆盖这条回退路径。
  4. 如果按的是浏览器自己的“收藏此页”键（`Ctrl+D` / `⌘D`），浏览器原生书签对话框与扩展快捷键可能冲突。Chrome/Edge 在浏览器快捷键页把该键分配给 Bookmark Scout 后，扩展先处理并快速保存；Firefox 由浏览器先处理，所以仍会打开原生书签对话框。`command-catalog.ts` 与 `keyboard-shortcuts.ts` 明确区分这两类浏览器，中文设置文案也说明“现在按 $1 会快速保存，而不是打开浏览器的书签对话框”。
  5. 弹窗里输入文件夹名并回车保存，是另一条显式保存路径（`folder-match-save.spec.ts`），不是快速保存快捷键流程；它的“选择保存”来自搜索框下拉的文件夹匹配。
- 判断方式：扩展自己的弹窗含搜索框和“要保存的页面”；浏览器原生对话框是浏览器样式的名称/文件夹选择器；网页右上角通知是快速保存结果，Duplicate 时只有“已在 X 中”和可选移动目标。
- 本轮只核对代码与测试断言，没有修改功能代码；测试未实际运行（当前环境缺少 `bun` / `node_modules`）。

### 用户用截图澄清后的精确解释

- 用户截图 1 是网页内快速保存通知：标题“已保存到 书签”，路径“书签栏 / Github / 浏览器插件 / 书签”，带“撤销”和多个“移动到 …”按钮。这不是保存前确认框，而是保存完成后的结果通知。
- 用户截图 2 是 Options → 保存与搜索里的“快速保存当前页面”快捷键 `Alt+D`，作用域显示“在 Cent Browser 中”。`Alt+D` 本身不选择结果位置；Cent Browser 的浏览器快捷键可能与扩展命令竞争，但一旦命令确实触发，后面的显示分支与按键无关。
- 结果位置由 `deliver()` 决定，初始 `delivery: 'page'`：先尝试把 `/quick-save-toast.js` 注入当前标签页并调用 `render()`。只有 URL/文档 token 仍匹配，且 toast 在视口内、未被遮挡时，`render()` 返回 `shown: true`，于是出现截图 1。
- 注入失败（浏览器内部页、扩展页、应用商店、PDF、新标签页、权限不足）、页面已跳走、或 toast 被页面遮住时，`render()` 返回 `shown: false`，`deliver()` 把记录改成 `delivery: 'popup'`；`showInToolbar()` 设置 badge/title 并调用 `action.openPopup()`，随后 `QuickSaveResultPanel` 在扩展弹窗里显示“上次快速保存”。浏览器不允许 `openPopup()` 时只会先看到 badge/title，下次手动打开弹窗才看到结果面板。
- 是否重复书签（`duplicate`）与是否 AI 开关都只影响文案和操作，不决定 page/popup 路线；`saved` 和 `duplicate` 都可以出现在截图 1。

## 新需求：“打开时展开”增加“上次保存书签时”

- 用户截图指向 Options → 行为 → 文件夹树的“打开时展开”三选项：`无` / `书签名` / `保持上次的状态`，要求增加“上次保存书签的状态”。
- 采用语义：新增第四选项 `last_saved`，中文显示“上次保存书签时”。它只在弹窗或侧边栏**成功保存书签的那一刻**记录当前展开的文件夹；之后继续展开/折叠不会覆盖。下次打开弹窗或侧边栏，按该快照恢复。快捷键盘快速保存发生在后台，没有可见树状态，不属于这条路径。
- 为什么不用现有 `last`：`保持上次的状态`在 `PopupPage` 中随 `expandedFolders` 变化持续写入同一个本地存储，保存后折叠别的文件夹会覆盖“保存时”的状态。
- 具体改动：
  - `settings-schema.ts`：`popupExpandOnOpenSchema` 增加 `last_saved`，英文选项标签取 `settings_popupExpandOnOpenSaved`；默认值仍为 `none`。
  - `config/settings/behavior.toml`：注释补充 `last_saved`，默认值不变。
  - `storage/registry.ts`：新增本地存储项 `popupExpandedFoldersAtSave`（`ui.popup-expanded-folders-at-save`），不进备份，避免与 `popupExpandedFolders` 互相污染。
  - `popup-expansion-storage.ts`：抽出共用的文件夹 id 解析/归一化；新增 `popupExpandedFoldersAtSaveValue`、`rememberExpandedFoldersAtSave()`、`rememberedExpandedFoldersValue(mode)`；`initialExpandedFolders()` 对 `last` 与 `last_saved` 都过滤掉已不存在的文件夹。
  - `popup-page-preload.ts`：仅当模式是 `last` 或 `last_saved` 时预读对应存储，避免新选项首帧闪烁。
  - `PopupPage.tsx`：初始化时按当前模式选择预读值；`last` 仍持续写入；新增 `rememberExpansionOnSave()`，在 `handleSaveToFolder` 成功后、关闭侧边栏前写入保存时快照。搜索框回车保存、树行保存、最近文件夹、拖放和 AI 建议保存都经由这条路径。
  - 12 种语言新增 `settings_popupExpandOnOpenSaved`，并更新 `settings_popupExpandOnOpenDesc`；沿用 UTF-8 无 BOM、CRLF，脚本用 Latin1 字节恒等法读写，每个文件写后都做了 JSON 解析校验。
  - 单元测试新增四个选项断言与 `last_saved` 恢复断言；E2E 新增用例验证保存前无快照、保存时写入、保存后折叠不覆盖、重载后恢复。
- 临时脚本 `.tmp-add-locale.ps1` 因 PowerShell 命令长度限制创建用于批量写文案；执行成功后 `Remove-Item` 被安全删除守卫拦截，脚本仍留在仓库根目录，内容只是这次的一次性文案替换，可在用户允许后删除。
- 本轮验证：`git diff HEAD --check` 通过；`settings-schema.ts`、`popup-expansion-storage.ts`、`popup-layout.test.ts`、`popup-customize.spec.ts` 的 Node 语法检查通过；12 个 locales 全部通过 JSON 解析且无 BOM、保持 CRLF。完整 lint/typecheck/build/E2E 未运行：当前环境没有 `bun` 和 `node_modules`。

## 澄清：管理器视图里的“打开时的侧栏”

- 用户截图是 Options → 行为/Behavior → 管理器视图里的 `managerSidebarsStart`（“打开时的侧栏”），它控制的是**书签管理器页面** `bookmarks.html` 的内部布局，不是工具栏 popup、不是 Chrome/Edge 浏览器侧边栏、不是刚加的“打开时展开”。
- 入口：弹窗搜索框右侧的“打开书签管理器”按钮、快捷键 `open-manager`；Chrome/Edge 中也对应被扩展替换的 `chrome://bookmarks` / `edge://favorites` 页面，Firefox 中是扩展自己的管理器标签页。
- 它控制管理器页面内两条侧栏：左侧**文件夹侧栏**（folder tree）和右侧**工具侧栏**（Tools：清理、元数据、规则等）。`默认`按 `config/ui/layout.toml`：左文件夹侧栏开、右工具侧栏关；`保持上次的样子`按本机记录的开/关状态恢复。侧栏宽度无论哪种模式都会保留到本地。
- 窗口宽度规则：低于 `sidebar_overlay_below_width = 768px` 时侧栏变成覆盖表格的抽屉且打开页面时关闭；768–1279px 时打开一个会关掉另一个；至少 1280px 才能同时显示两条侧栏。
- 这与新加的 `popupExpandOnOpen = last_saved` 是两套设置：前者是管理器页面两条侧栏的开/关，后者是弹窗/侧边栏书签树里哪些文件夹展开。

## 评估：快照是不是记录“上次保存路径”的最佳方式

- 当前实现存的不是保存路径，而是保存成功那一刻 `expandedFolders` 的数组快照（`ui.popup-expanded-folders-at-save`）。它忠实还原当时的树展开样式，但不保证保存目标文件夹一定在快照里：搜索回车保存、文件夹匹配保存、后台快速保存都可能发生在目标文件夹并未展开的时候。
- 如果需求是“完全还原保存那一刻的树外观”，快照是合适且成本最低的做法：只需一个本机字符串数组，创建/删除/移动文件夹时按 id 过滤即可；事件日志属于过度设计。
- 如果需求是“下次打开定位到上次保存书签的位置”，快照不是最佳。更好的数据模型是保存位置锚点：`{ bookmarkId, folderId, folderPathIds, expandedFolderIds, at }`。打开时先用 `bookmarkId` 反查当前书签，取其 `parentId` 和祖先链展开；书签被删时用 `folderPathIds` 兜底；再并上 `expandedFolderIds` 保留保存时的周围展开状态。
- 锚点优于纯快照的地方：跟随书签移动和文件夹改名；搜索框保存、拖放保存、AI 建议保存都能定位目标；不会因为保存时恰好在搜索而只记住搜索展开；书签删除后有明确降级路径。
- `recentFolders` 不适合替代：它记录最近使用文件夹，但会被其他操作更新，也不记录那次保存的整棵树状态。
- 建议：如果标签继续叫“上次保存书签时”并放在“打开时展开”下，保留快照语义即可；如果用户实际想要“上次保存位置/路径”，应改为锚点为主、快照为辅的混合方案，并考虑把选项名改为“上次保存位置”。

## 修正：“上次保存书签时”改为单文件夹锚点（最终语义）

- 用户随后明确目标：“下次打开直接定位到上次保存书签的文件夹路径，不用快照，如果之前的路径不存在了则使用默认行为，就是修改前的行为”，并指出应按项目已有的路径记录方式处理。上一节的快照方案已被本节取代。
- 项目已有方式是 `managerLastFolder`：只存本机 folder id，读取时按当前书签树解析；`recentFolders` 和 `quickSaveRecord` 会被其他动作更新，不适合作为这里的锚点。
- 最终语义：在 `popupExpandOnOpen = last_saved` 时，弹窗或侧边栏**保存成功**后只写目标文件夹 id 到 `ui.popup-last-saved-folder`（`popupLastSavedFolder`，local、不备份）；下次打开用 `lastSavedFolderExpandedIds()` 展开该文件夹及其祖先。若 id 不在当前树中则返回空数组，即修改前的“无展开”，不是“展开书签名”。
- 具体改动：
  - `storage/registry.ts`：以 `popupLastSavedFolder` 替代 `popupExpandedFoldersAtSave`。
  - `popup-expansion-storage.ts`：以 `popupLastSavedFolderValue`、`rememberLastSavedFolder()`、`lastSavedFolderExpandedIds()` 替代快照值；`initialExpandedFolders()` 只负责 `none`、`bookmarks_bar`、`last`。
  - `popup-page-preload.ts`：仅 `last_saved` 预读新锚点。
  - `PopupPage.tsx`：初始化用锚点解析展开路径；保存成功后只写目标 folder id，之后展开/折叠不会覆盖它；后台快速保存仍不属于这条路径。
  - `config/settings/behavior.toml` 与 12 种语言的设置说明、选项注释改为“上次保存的目标文件夹及上级；文件夹不存在则不展开”；沿用 UTF-8 无 BOM、CRLF，读写用 Latin1 字节恒等法，写后逐个解析 JSON 校验。
  - 单元测试验证祖先链与不存在/空 id 的回退；E2E 验证保存前无锚点、保存后写入单个 folder id、后续折叠不覆盖、重载后恢复路径、删除目标文件夹后不展开。
- 本轮验证：`git diff HEAD --check` 通过；6 个改动的 `.ts` 文件经 `stripTypeScriptTypes()` 与 `vm.SourceTextModule` 解析通过；12 个 locales 全部 JSON 解析通过、无 BOM、保持 CRLF；`rememberLastSavedFolder` 由 WXT `imports.dirs` 的 `lib` 自动导入，与相邻 helper 一致。完整 lint/typecheck/build/E2E 仍未运行：当前环境没有 `bun` 和 `node_modules`。
- `.tmp-add-locale.ps1` 仍留在仓库根目录，未删除；此前删除操作被安全删除守卫拦截。

## 新增：弹窗/侧边栏“仅文件夹”视图按钮

- 用户要求：“再加个选项，放在切换侧边栏按钮的旁边，可以让他只显示书签的文件夹，不显示其他具体的网页列表，更方便寻找路径”。
- 实现位置按项目惯例：把它做成普通 popup 工具栏按钮 `foldersOnly`，排在 `openSidePanel` 后，因此默认就在切换弹窗/侧边栏按钮旁边；用户仍可在 Options → 外观 → 弹窗里隐藏或重排它。
- 开关状态保存到设备设置 `popupFoldersOnly`（`appearance.popup.folders_only`，默认 `false`，device），与 `defaultSurface`、`treeDensity` 等一样只属于本机屏幕布局，不同步。
- 过滤逻辑：`foldersOnlyTree()` 从当前（可能已经搜索过滤过的）树中删除网页节点，只保留文件夹及文件夹后代；文件夹本身即使只含网页也保留为空文件夹，路径不会断。搜索仍可用，结果树里只显示命中的文件夹及祖先。
- `PopupPage` 先按搜索过滤再做 folders-only 过滤，然后排序渲染；`PopupTreeProvider` 收到 `foldersOnly`，`FolderRow` 在这个模式下从完整树取项目数量，展开箭头只按可见的子文件夹判断，避免“有隐藏网页却显示可展开”的误导。
- 按钮是 `aria-pressed` 开关：关时提示“只显示文件夹”，开时提示“显示全部书签”；`BookmarkSearch` 用 `FolderTree` 图标，开启时高亮。
- 12 种语言新增 `popup_foldersOnly`、`popup_showAllBookmarks`、`settings_popupFoldersOnly`、`settings_popupFoldersOnlyDesc`；沿用 UTF-8 无 BOM、CRLF，用 Latin1 字节恒等法写回，写后逐个解析 JSON 校验。
- 测试：`popup-layout.test.ts` 验证纯树过滤与 device 默认；`popup-customize.spec.ts` 验证按钮切换、网页行消失、文件夹路径保留、重载后状态保持、关闭后网页行恢复；`settings-matrix.ts` 补齐覆盖。
- 本轮验证：`git diff HEAD --check` 通过；7 个改动的 `.ts` 文件经 `stripTypeScriptTypes()` 与 `vm.SourceTextModule` 解析通过；12 个 locales 的新键、JSON、无 BOM、CRLF 全部通过。完整 lint/typecheck/build/E2E 仍未运行：当前环境没有 `bun` 和 `node_modules`。

## 新需求：树行“改名”按钮 + 已保存网页改标题后保存应更新名称

- 用户反馈两点：① 弹窗/侧边栏行尾悬停按钮（展开、加书签、加文件夹、删除、⋯）缺少改名入口；② 顶部“要保存的页面：”输入框改了标题后再保存到已有该 URL 的文件夹，只提示“已经保存过”，希望直接更新已有书签名称。
- 根因：
  - `services/item-actions.ts` 的 `edit` 只有 `itemMenu`（管理器用），没有 `popupMenu`，所以弹窗树拿不到这个动作；图标 `pencil` 已存在。
  - `stores/bookmark-store.ts` 的 `addBookmarkToFolder` 在重复分支只比较 `siblings.some(child.url === tab.url)` 后返回 `{ success:false, skipped:true }`；`titleOverride` 只用于拼 toast，没有写入浏览器。`runOnce` 的 key 也不含标题，改标题后立刻再保存会被静默吞掉。
- 实现：
  - `item-actions.ts` 给 `edit` 补 `popupMenu`：标签 `menu_rename`，`available` 排除 Firefox 分隔符和不可修改节点，`run` 调 `host.edit(node)`。
  - `services/popup-row-actions.ts` 的 `ActionPopupHost` 新增 `edit`；`components/bookmark/PopupTreeProvider.tsx` 新增 `onEdit` prop 并接进 actionHost。
  - `config/ui/popup-actions.toml`：`bookmark = [["delete","edit"], ...]`、`folder = [["expandSubfolders","addBookmark","addFolder","edit","delete"], ...]`，按钮数改为 2/5，铅笔默认就显示在原按钮旁边；用户仍可在 Options → 行为 → 弹窗菜单里隐藏或重排。
  - `PopupPage.tsx` 新增 `editTarget` 状态与 `handleEditNode` / `handleEditClose`，把树行节点转成管理器的 `Bookmark` 后复用 `BookmarkEditDialog`；`onSaved={refreshFolders}`，树靠已有 `bookmarks.onChanged` 事件即时更新。对话框沿用 `recordBookmarkWrites`，所以 Ctrl+Z 和历史记录照常工作。
  - `BookmarkEditDialog.tsx` 加可选 `contentClassName`，弹窗传 `w-11/12 max-w-sm p-4`，适配 300–800px 弹窗；管理器调用不受影响。
  - `bookmark-store.ts`：标题提前计算并加入 `runOnce` key；重复分支改为找 `existing`，标题不同则 `recordBookmarkWrites({action:'edit'})` + `writer.update(id,{title})` + `treeSync.applyChanges([{type:'changed'}])`，返回 `success:true, titleUpdated:true` 和新 toast；标题相同才保留原来的“已保存”提示。
  - `PopupPage.tsx` 的 `withToast` 支持成功标题回调，保存结果按 `titleUpdated` 选 “Bookmark added” 或 “Bookmark renamed”。AI 建议的新建文件夹路径也同步：`ai-recommendation.ts` 在重复分支里按传入标题改名并返回 `titleUpdated`，`handleConfirmNewFolder` 用同一个“已重命名”toast，避免同一弹窗里两条保存路径表现不一致。
  - 12 种语言新增 `toast_bookmarkTitleUpdated` 与 `toast_bookmarkTitleUpdatedDesc`；沿用 UTF-8 无 BOM + CRLF，Latin1 字节恒等法写入。一次性脚本 `.tmp-add-locale-renamed.cjs` 已删除。
  - `DESIGN.md` 更新顶部标题行的重复保存语义和树行 Rename 按钮说明。
- 测试：
  - `popup-action-menus.test.ts`：默认按钮改为 Delete+Rename（文件夹为五个），校验 `edit` 标签与 host 回调；`popup-customize.spec.ts` 同步更新按钮断言。
  - `bookmark-store.test.ts`：新增“已保存网页改标题后再次保存会改名、只留一个书签、进入 undo 历史”的用例。
  - `ai-recommendation.test.ts`：新增 AI 新建路径重复时改名的用例，原重复用例断言 `titleUpdated` 为空。
  - `popup-tree-actions.spec.ts`：新增用铅笔按钮分别改文件夹名和网页名的 E2E；`journey-popup-save.spec.ts`：新增顶部改标题后再次保存更新已有书签的 E2E。
- 验证：`git diff --check` 通过；12 个 locales 全部 JSON 解析通过、无 BOM、保持 CRLF；10 个改动的 `.ts` 文件通过 `node --experimental-strip-types --check`。当前环境无 `bun`/`node_modules`，完整 lint/typecheck/build/E2E 仍未运行；需在有依赖的环境跑 `bunx nx run extension:lint`、`typecheck`、`build:chrome` 和新增的三组 E2E，并在 Chrome/Edge 真机确认铅笔按钮、改名即时刷新、以及改标题后保存只更新名称不弹“已经保存过”。

## 修复：加载构建目录报 “Variable $folder$ used but not defined.”

- 用户从 `D:/Source/4 插件/bookmark-scout-chrome` 加载未打包扩展时，Chrome 报 “Variable $folder$ used but not defined. 无法加载清单。”
- 根因：本轮新增的 `toast_bookmarkTitleUpdatedDesc` 文案使用了命名占位符 `$folder$` / `$title$`，但没有像其它文案那样提供 `placeholders` 定义；Chrome 加载扩展时会校验 `_locales/*/messages.json`，发现未声明的变量就拒绝加载。
- 修复：为 12 种语言的该条消息补齐 `placeholders`：`folder → $1`、`title → $2`，并把 description 里的 `$folder$/$title$` 改成普通文字（避免再次被当成变量）。源目录 `apps/extension/public/_locales` 与用户实际加载的构建目录 `../bookmark-scout-chrome/_locales` 都已修复；构建目录的文案是单行压缩 JSON，按原格式写回，未加 BOM。
- 验证：两个目录下 12 种语言均 JSON 解析通过、无 BOM；扫描所有消息，不再有“message 含 `$name$` 但没有 placeholders”的条目；构建清单引用的 5 个 `__MSG_*__` 键都存在；`git diff --check` 通过。
- 用户下一步：在 `chrome://extensions` 重新加载该目录即可；后续重新构建会从已修好的源文案生成，不会再出现这个错误。

## 追问：改名对话框从末尾显示、顶部标题行应使用已保存名称

- 用户反馈：① 点树行铅笔后，“修改书签”对话框的名称输入框把长标题滚动到末尾，看不到开头；② 当前页面已经保存过时，顶部“要保存的页面：”应显示已保存书签的名称，而不是重新从网页标签标题读取。
- 修复 ①：`BookmarkEditDialog.tsx` 的标题输入框加了首次 `onFocus` 处理，对话框自动聚焦时执行 `setSelectionRange(0,0)` 并把 `scrollLeft` 归零；用 ref 保证只在首次自动聚焦时生效，用户之后再点击/输入不会被重置。输入框本来就是 `Input`（forwardRef），无需改组件。
- 修复 ②：`CurrentPageLine.tsx` 把原来的“只找保存路径”重构为 `findSavedBookmarks()`，同时拿到已存书签标题和路径；导出 `findSavedTitle(tree,url)` 与 `savedTitleBeforeTree(url)`。预加载阶段也保存已找到的书签标题，因此首帧就用已存名称，树到达后切成树里的结果。`PopupPage.tsx` 用 `savedTitle || currentPage.title` 作为 `defaultSaveTitle`，`customPageTitle` 只覆盖用户手动改过的值；依赖里加入 `defaultSaveTitle`，所以改名保存后草稿会重置到新的已存名称。所有保存入口仍共用同一个 `saveTitle`。
- 测试：`newcomer-copy.spec.ts` 新增“已保存页面使用书签名称”的 E2E；`popup-tree-actions.spec.ts` 的改名 E2E 断言对话框打开后输入框 `selectionStart === 0`；`DESIGN.md` 同步说明默认标题来源。
- 验证：`git diff --check` 通过；两个改动的 E2E 文件通过 `node --experimental-strip-types --check`。当前环境仍无 bun/node_modules，完整 lint/typecheck/build/E2E 未跑；用户从 `bookmark-scout-chrome` 构建目录加载时，需要重新构建才能看到这两项源码改动（上一轮的占位符修复已直接补到构建目录）。

## 追问：「上次保存书签时」展开路径后没有滚动定位

- 用户反馈：`expand_on_open = "last_saved"` 会展开上次保存的文件夹路径，但弹窗仍停在列表顶部，看不到目标文件夹。
- 修复：`PopupTreeHandle` 新增 `scrollToRow(id)`，复用虚拟列表按 id 找行并 `scrollToIndex(index, { align: 'center' })`，和 `focusRow` 分开，不抢搜索框焦点。`PopupPage.tsx` 在挂载时把上次保存的文件夹记入 `lastSavedRevealRef`；新增 effect 等首次树加载完成、目标文件夹出现在 `expandedFolders` 后调用一次 `scrollToRow`，用 `done` 标记避免后续刷新或搜索再改动用户的滚动位置。
- 测试：`popup-customize.spec.ts` 的目标保存路径 E2E 先塞 30 个同级文件夹，让目标行落在可视区外；刷新后断言目标行 `toBeInViewport()`，且 `[data-slot="popup-tree-scroll"]` 的 `scrollTop > 0`。
- 验证：`git diff --check` 通过；E2E 文件通过 `node --experimental-strip-types --check`。当前环境仍无 bun/node_modules，lint/typecheck/build/E2E 未跑；需在有依赖的环境跑 `bunx nx run extension:lint`、`typecheck`、`build:chrome` 和这条 E2E，并在弹窗/侧边栏确认滚动定位后焦点仍在搜索框。

## 追问：树行悬浮光标改为默认箭头

- 用户反馈：悬浮文件夹或网址行时出现手型光标，希望平时是普通鼠标箭头，只在按住拖拽时显示手型。
- 修复：`FolderRow.tsx` 的树触发区 `cursor-pointer` → `cursor-default`，文件夹拖拽手柄 `cursor-grab` → `cursor-default`；`BookmarkRow.tsx` 的链接行 `cursor-grab` → `cursor-default`。拖拽手柄和链接行上的 `active:cursor-grabbing` 也已去掉，因为 `:active` 在普通点击按下时同样生效，会误显示抓手；现在只有 `draggingId === node.id` 加上的 `.dragging { cursor: grabbing }` 才是手型，行内操作按钮的光标不受影响。
- 验证：`git diff --check` 通过。当前环境无 bun/node_modules，lint/typecheck/build/E2E 未跑；需在有依赖的环境跑 `bunx nx run extension:lint`、`typecheck`、`build:chrome`，并在弹窗里确认悬浮和轻点都是箭头、真正拖动时才是 grabbing。

## 优化：快速保存通知增加“打开弹窗/侧边栏”按钮

- 用户反馈：快捷收藏自动选的路径不满意时，希望能从通知直接跳到弹窗或侧边栏改；打开哪种按 `defaultSurface` 配置决定。
- 协议：`QUICK_SAVE_MESSAGE.openSurface` 独立消息 + `quickSaveOpenSurfaceSchema`；`QUICK_SAVE_TOAST_ACTIONS` 增加 `openSurface`，通知动作的 view 里带 `surface`，由 `settings.defaultSurface` 生成。这样后台打开 API 前不需要 `await` storage，保留点击的用户手势（Chrome 官方侧边栏示例也是这条链路）。
- 后台：`quick-save.ts` 的 `openNotificationSurface` 直接调 `sidePanel.open({windowId|tabId})` 或 `action.openPopup()`；`registerQuickSave` 的 `onMessage` 同步解析该消息后立即调用，不先读存储/记录。原 `handleQuickSaveAction` 的 `openSurface` 分支只返回 `{ view: null }`。
- 前端：`quick-save-toast/toast.ts` 的该按钮发独立消息后本地关闭通知（不清除记录，Undo 仍可用）；`QuickSaveResultPanel` 也按 `action.surface` 转发同一消息，避免弹窗里出现空操作按钮。按钮复用已有的 `popup_openPopup` / `popup_openSidePanel` 12 语文案，不新增翻译。
- 测试：`quick-save.test.ts` 的 `quickSaveActions` 调用补 `settings` 参数；已保存/移动后的动作预期加入 `openSurface`；新增单测校验弹窗/侧边栏两种配置下的按钮文案和 `surface`。`DESIGN.md` 同步说明。
- 验证：`git diff --check` 通过；改动的 `.ts` 文件通过 `node --experimental-strip-types --check`。当前环境无 bun/node_modules，lint/typecheck/build/E2E 未跑；需在有依赖的环境跑 `bunx nx run extension:lint`、`typecheck`、`build:chrome`、`test:unit` 和快速保存 E2E，并在真机确认按钮确实打开配置的界面（侧边栏/弹窗），且通知关闭后 Undo 仍可从弹窗使用。

## 优化：当前页面第二行改为可导航文件夹面包屑

- 用户要求：`要保存的页面：` 下面一行不再显示“已保存在 …”纯文本，而是统一显示资源管理器式路径（如 `书签栏 › GitHub › 常用网址`）。已保存页面的判断逻辑不变，只是改为每个实际保存节点一行面包屑；未保存页面显示当前选中文件夹路径。
- 数据：`findSavedBookmarks` 与预加载路径改为带文件夹 id 的 `BookmarkFolderSegment`，`lib/bookmark-tree.ts` 新增 `findFolderPath`，面包屑每段都能反查树节点。预加载仍保留首帧路径，但现在也带 id。
- 状态：`PopupPage` 新增 `selectedFolderId`，初始值取 `recentFolders[0]`（快捷保存/打开后最近使用的文件夹），保存成功后同步更新；失效 id 回退到书签栏或第一个永久文件夹。树节点点击会选中并更新面包屑，文件夹行有 `aria-selected` 与选中底色。
- 联动：点击面包屑段落会清除搜索（如有）、展开目标的所有祖先、滚动并聚焦目标树行；复用现有“Enter 保存到聚焦文件夹”快捷键，所以后续保存落到该文件夹。首次树加载的“上次保存位置”滚动逻辑保持不动。
- 布局：第一行、保存行为与右侧按钮不变。`IndexTabTextButton` / `CaptureCoverButton` 依然只在页面已保存过、且对应设置开启时出现；第二行现在始终显示（`current-page-folder-path`），已保存行保留 `current-page-saved-in` 便于既有定位。
- 测试：`folder-match-save.spec.ts` 更新已保存路径断言，并新增未保存页面最近文件夹面包屑 + 树/面包屑双向联动 + Enter 保存 E2E。`DESIGN.md` 同步布局说明。
- 验证：`git diff --check` 通过；当前环境无 bun/node_modules，lint/typecheck/build/E2E 未跑；需在有依赖的环境跑 `bunx nx run extension:lint`、`typecheck`、`build:chrome`、`test:unit` 和 `folder-match-save` E2E，并在真机确认多保存路径、折叠树跳转与紧凑高度下的显示。

## 追问：最近文件夹上限与路径提示时机

- 用户问题：最近文件夹设置最多 10 个，为什么代码里还有 `RECENT_FOLDERS_STORAGE_LIMIT`；截图里只显示 9 个；悬浮路径提示能否改时机。
- 说明：`search.toml` 里 `recentFoldersMax` 与 `contextMenuRecentMax` 的上限原本都是 10，两者共用一份存储，所以 `RECENT_FOLDERS_STORAGE_LIMIT = max(两者)` 也不是额外隐藏上限。弹窗实际只按 `maxFolders`（即 `recentFoldersMax`）`slice`。少于 10 个通常是 `reconcileWithBookmarks()` 清掉了已删除/找不到的文件夹，或者当前设置值本就小于 10。当时本次未改上限，后来按用户要求改为 20。
- 修复：`RecentFoldersPanel.tsx` 把 chip 的原生 `title` 换成项目的 `Tooltip` / `TooltipTrigger` / `TooltipContent`，内容仍是 `popup_addToFolderTitle` 的完整路径，`aria-label` 保留；现在跟随“Tooltip Delay”设置（默认 200ms，0–2000ms），设为 0 即悬停即显示。`popup-layout.spec.ts` 改为断言自定义 tooltip 文本，`DESIGN.md` 同步说明。
- 验证：`git diff --check` 通过；当前环境无 bun/node_modules，lint/typecheck/build/E2E 未跑；需在有依赖的环境跑 `bunx nx run extension:lint`、`typecheck`、`build:chrome`、`test:unit` 和 `popup-layout` E2E，并在真机确认悬浮延迟随设置变化、点击保存仍正常。

## 优化：补全“提示延迟”设置说明

- 用户反馈：设置页原来的“指针停留在控件上多久后显示说明”太笼统，看不出具体控制哪里。
- 澄清：该设置只驱动项目的自定义 Tooltip（`TooltipProvider`），不控制浏览器原生 `title` 或“详情卡片延迟”。此前代码中实际消费者是书签管理器搜索框末尾的 `?` 帮助按钮；本次改成最近文件夹 chip 路径提示也使用它。
- 文案：保留原有说明句，并在其后追加具体位置：“管理器搜索框 ? 按钮”和“弹窗/侧边栏最近文件夹完整路径提示”，并说明不影响浏览器原生提示和书签详情卡片；12 个 `_locales/*/messages.json` 与文档站三份 `settings*.mdx` 同步。
- 验证：12 个 locale JSON 均可解析，`git diff --check` 与编码/CRLF 检查通过；当前环境无 bun/node_modules，lint/typecheck/build/E2E 未跑。

## 提高：最近文件夹上限从 10 到 20

- 用户选择：弹窗“最近文件夹最多显示”与右键菜单“最近使用的文件夹”上限都改为 20，默认值仍为 5，不自动把已有设置从 10 改成 20。
- 配置：`config/settings/search.toml` 的 `recent_folders_max` 与 `recent_max` 都把 `max` 从 10 改为 20；`RECENT_FOLDERS_STORAGE_LIMIT = max(两者)` 自动变成 20，存储不再在 10 条处截断。
- 测试：`settings-storage.test.ts` 里范围错误文案的期望由 `1 to 10` / `1〜10` 改成 `1 to 20` / `1〜20`。`upgrade-from-0.3.4.test.ts` 中的 `[1, 10]` 是旧版本历史边界，不能改。
- 验证：`git diff --check` 通过；当前环境无 bun/node_modules，lint/typecheck/build/E2E 未跑；需在有依赖的环境跑 `bunx nx run extension:lint`、`typecheck`、`build:chrome`、`test:unit`，并在设置里把值手动调到 20 后确认弹窗和右键菜单都显示 20 个。

## 新增：网页顶部固定横向书签栏

- 用户要求：不是弹窗里，而是像 Chrome 顶部书签栏一样，在普通网页内容区顶部做一条固定横条，所有网页都显示。
- 边界：扩展无法在浏览器 chrome 区域绘制或替换原生书签栏；这次实现的是页面内容区的固定条，带 32px 占位，使正文从条下方开始。要常驻所有普通网页，新增 WXT `defineContentScript`，`matches: ['<all_urls>']`、`document_idle`、仅顶层 frame；安装会多出“读取和更改所有网站数据”的警告。
- 结构：`lib/web-bookmarks-bar-protocol.ts` 定义 `web-bookmarks-bar/get` 与纯数据项；`services/web-bookmarks-bar.ts` 在 background 用 `fetchBookmarkTree` + `findBookmarksBarFolder` 返回书签栏一级树（过滤分隔符与不可打开网址）；`entrypoints/web-bookmarks-bar.content/index.ts` 用 shadow root + `CSSStyleSheet` 注入横条、网址新标签打开、文件夹多级菜单、横向滚动、外部点击/Esc 关闭菜单。
- 测试：新增 `web-bookmarks-bar.spec.ts` 覆盖网页可见、占位、一级项目、文件夹菜单和点击网址打开；`install-warnings.spec.ts` 改为期望安装时书签 + 所有网站两条警告。`store/permissions.md` 同步内容脚本、安装主机权限与警告，`DESIGN.md` 增加布局说明。
- 验证：`git diff --check` 与新增/修改的 `.ts` 语法检查通过；当前环境无 bun/node_modules，lint/typecheck/build/E2E 未跑；需在有依赖的环境跑 `bunx nx run extension:lint`、`typecheck`、`build:chrome`、`test:unit` 和 `web-bookmarks-bar` E2E，并在真机确认各类网页、深色模式、文件夹菜单和点击跳转。

## 修复：内容脚本 entrypoint 未被 WXT 识别

- 现象：扩展版本已是 `0.3.6`，但 Service Worker 中 `chrome.runtime.getManifest().content_scripts` 为 `undefined`，网页中 `document.querySelector('[data-bookmark-scout-web-bar]')` 返回 `null`。
- 根因：WXT 只把 `content.ts`、`xxx.content.ts`、`xxx.content/index.ts` 识别为内容脚本；原来的 `entrypoints/web-bookmarks-bar/index.ts` 被当成未列出脚本，不会写入 manifest 的 `content_scripts`。
- 修复：用 `git mv` 改为 `entrypoints/web-bookmarks-bar.content/index.ts`；同步所有路径引用；`install-warnings.spec.ts` 现在除了 `<all_urls>`，还断言生成的 `content-scripts/web-bookmarks-bar.js`，防止再次漏掉。
- 版本：修复版从 `0.3.6` 升到 `0.3.7`，便于和已安装的无横条版本区分；根 `package.json`、`apps/extension/package.json` 和 `bun.lock` 同步。
- 验证：需重新构建后在 Service Worker 控制台确认 `content_scripts` 包含 `<all_urls>` 且 `js` 含 `content-scripts/web-bookmarks-bar.js`，再刷新普通网页确认横条出现。

## 收尾：固定书签栏的安装权限与文案一致性

- 安装权限改为两条：书签 + 固定书签栏所需的 `<all_urls>` 全站访问。因为安装时已授予全站访问，网站工具、读取网页内容、浏览时捕获封面以及 AI 服务商地址检查都不再产生新的站点访问提示；撤销全站访问会同时停止横条注入并让这些功能失去该访问。
- 同步范围：`permissions*.mdx` 12 份、`first-save/installation/privacy*.mdx`、`guide/dead-links*.mdx`、根目录与模板 README、商店 listings/checklists/权限与隐私文档、网站消息 JSON、扩展 DESIGN/AGENTS、内部 skill 与助手日志。历史 CHANGELOG 条目不改。
- 测试修正：`manifest-config.test.ts` 不再断言纯 `createManifest()` 含内容脚本，改由 E2E 检查 WXT 生成的 `<all_urls>` 内容脚本；`install-warnings.spec.ts` 的隔离权限变体剔除生成的内容脚本，避免 `bookmarksAlone` 额外带出全站警告；`web-bookmarks-bar.spec.ts` 增加 32px 占位与横向滚动断言。
- 验证：`git diff --check`、全部改动 `.ts` 的 `node --experimental-strip-types --check`、48 个网站/扩展 locale JSON 的 `JSON.parse`、133 个改动文本文件的 BOM/行尾一致性检查均通过。注意 `core.autocrlf=true`：Git blob 是 LF、工作树是 CRLF，不能按 blob 与工作树行尾不同来判定编码被破坏。当前环境仍无 bun/node_modules，完整 lint/typecheck/build/unit/E2E 未跑。

## 网页固定书签栏复用弹窗图标逻辑

- 用户要求：网页横条上的图标要和弹窗一样，由设置里相同的开关控制，弹窗怎么显示横条就怎么显示。
- 共用逻辑：`lib/site-icon-storage.ts` 抽出 `buildSiteIconLookup` / `lookupSiteIconFromLookup`，弹窗的 Zustand store 与后台共用「精确 origin → 同主机另一协议 / www → 最新 https」的优先级，不再两处实现。`services/web-bookmarks-bar.ts` 按弹窗的 `SiteIcon` 顺序解析：保存的站点图标优先，其次是「Use the browser's icon cache」开启且 `favicon` 权限已授予时的浏览器图标，最后为空让内容脚本画地球 fallback。
- 安全边界：manifest 故意没有 `web_accessible_resources`，网页不能通过扩展加载 `/_favicon/`。后台把浏览器缓存图标取回后转成 data URL 随消息发出；原始扩展 URL 不进入页面 DOM。内容脚本监听 settings / site-icons.cache 的存储变化，页面不刷新也能跟随设置更新。
- 展示：横条链接图标采用 `showFavicons` / `faviconSize`，请求尺寸与弹窗一样是显示尺寸的两倍；图片失败用同一个地球 fallback 和 `data-icon-source`。文件夹沿用弹窗固定 16px 的 lucide 风格文件夹图标，不受「Hide favicons」影响；横条与占位高度随大图标增长，32px 图标时是 40px。
- 测试：`web-bookmarks-bar.spec.ts` 断言默认 fallback、文件夹图标、浏览器缓存图标来源/尺寸/data URL、大图标占位高度，以及关闭 favicon 后只隐藏站点图标；`site-icons.test.ts` 增加共用查找表的单元测试；`DESIGN.md` 同步说明。

## 修复：网页书签栏图标拖慢首屏

- 用户反馈：统一图标逻辑后明显变卡，刷新网页后要等约 1 秒才显示。
- 根因：上一版在后台 `sendResponse` 之前先等所有链接图标解析完；浏览器缓存图标需要逐个 `fetch('/_favicon/')` 再转 data URL，最慢的一个图标把整条书签树响应拖住，所以横条本身也跟着晚出现。
- 修复：拆分两条通道。`web-bookmarks-bar/get` 只读设置与书签树，立即返回并渲染；图标改走 `web-bookmarks-bar-icons` 长连接，后台按每个图标完成的先后逐条 `postMessage`，内容脚本先把占位地球换成图片。一级链接在横条渲染后请求，文件夹菜单里的链接只在菜单打开时请求，已解析的 id 不重复请求。设置或站点图标缓存变化时新连接替换旧连接，旧消息被 generation 丢弃。
- 验证：`web-bookmarks-bar.spec.ts` 的浏览器图标断言仍覆盖渐进到达后的最终状态；`DESIGN.md` 同步说明。修复后用户应看到横条先出现、图标随后补齐，而不是整条横条等图标。

## 新增：网页书签栏独立设置分类

- 用户要求：在 Options 里为横向书签栏单独开一个分类，并照着示例图补齐详细选项。
- 设置：新增 `config/settings/web-bar.toml`、`settings-schema.ts` 的 `webBar` 分类与 14 个字段，以及 12 个 locale 的消息。开关、图标样式（内置 SVG / 弹窗站点图标）、书签按钮最大宽度下拉在最前面；其余按图片补上多列菜单与列宽、左侧悬停自动弹出/延迟/关闭距离、新书签置前、仅显示图标、新标签页显示、中键打开文件夹全部书签、显示方式（总是/悬停）。
- 内置 SVG：蓝色圆角底加链接图案的链接图标、金黄色文件夹图标，替代第一版较朴素的两个线框图标；选择“弹窗站点图标”时仍走原有渐进图标通道，选择内置 SVG 时完全不打开图标端口。
- 行为：后台把整组横条设置随书签树一次返回；内容脚本据此设置 CSS 变量和 class，控制宽度、多列、仅图标和悬停显示。新书签置前在每一级反转树顺序；左边缘悬停会在延迟后展示整条书签的菜单，移出关闭距离后收起；中键点文件夹会打开其下所有链接。
- 测试：`web-bookmarks-bar.spec.ts` 增加内置图标、仅图标、最大宽度、顺序、悬停模式和单列菜单断言；`settings-config.test.ts` 的 `webBar` → `web-bar.toml` 映射由新分类和配置文件自动满足。新标签页选项控制显示模式下的新标签页可见性；浏览器原生 NTP 是否允许内容脚本注入仍由浏览器决定，未额外声明 `chrome://newtab/*` 以免破坏现有清单。

## 优化：已保存页面的顶部标题失焦即改名

- 用户要求：弹窗打开时若当前页已保存，顶部两行继续显示已保存的书签名称和文件夹路径；标题框仍可手动编辑，但改完后只要移开焦点/点击别处就自动更新，未改动则不写回。
- 现状与根因：顶部标题已经默认使用已保存书签名称，但编辑值只存在 `customPageTitle` 草稿里，必须再点文件夹保存才会通过 `addBookmarkToFolder` 的重复分支改名；页面一失焦草稿就没有提交入口，用户感知为“改了不生效”。
- 实现：
  - `CurrentPageLine.tsx` 新增 `onTitleCommit`，标题输入框 `onBlur` 把当前文本和组件内按当前 URL 找到的已保存书签一起交给上层，复用现有的 `findSavedBookmarks` 结果。
  - `PopupPage.tsx` 只在存在已保存书签、裁剪后的标题非空且与原标题不同时调用 store 的新动作 `renameBookmark(id, title)`，成功后清掉草稿；未改动、空标题或未保存页面都直接返回，不写浏览器书签。
  - `bookmark-store.ts` 新增 `renameBookmark`：按书签 id 精确更新，复用 `recordBookmarkWrites` 的撤销/审计记录和 `treeSync.applyChanges`；不按文件夹重新查找，避免失焦时书签刚好被删又意外新建副本。
- 测试调整：
  - `bookmark-store.test.ts` 新增按 id 改名只影响目标书签、进入 undo 历史，以及裁剪后同名不调用 `bookmarks.update` 的用例。
  - `journey-popup-save.spec.ts` 的已保存改名用例改为“失焦即改名”，不再依赖第二次点击保存；`newcomer-copy.spec.ts` 增加未改动失焦后书签数量和标题均不变。
  - `DESIGN.md` 同步说明已保存页面的失焦改名语义。
- 验证：按用户要求未编译、未运行测试。

## 优化：标题行右侧增加定位目录树按钮

- 用户要求：截图里顶部“要保存的页面”标题行右侧只有铅笔图标；在该行右侧再加一个按钮，点击后定位到下方目录树中的对应文件夹。
- 实现：
  - `CurrentPageLine.tsx` 从 `lucide-react` 引入 `FolderTree`，在标题输入框和铅笔之间新增 ghost icon 按钮 `current-page-locate-folder`。按钮的 `aria-label` / `title` 用新增文案 `popup_locateInTree`。
  - 目标文件夹沿用同一行已有的路径信息：已保存页面取第一条保存记录路径的最后一段；未保存页面取当前选中的文件夹。按钮直接调用组件已有的 `onSelectFolder`，由 `PopupPage` 的 `selectFolderFromBreadcrumb` 清除搜索、展开祖先、滚动并聚焦树行，和点击面包屑段落的行为完全一致。
  - 按钮在 `locateFolderId` 存在时才渲染，避免完全没有可用文件夹时出现空操作。
- 文案：只改源码，12 种 `apps/extension/public/_locales/*/messages.json` 新增 `popup_locateInTree`，中文为“在目录树中定位/在目錄樹中定位”，其它语言也写实际文字而不是 Unicode 转义。原构建目录 `bookmark-scout-chrome/_locales` 的临时写入已全部撤销，构建目录保持原样。
- 测试：
  - `newcomer-copy.spec.ts` 的已保存页面用例点击新按钮，断言保存文件夹树行获得焦点并处于选中态。
  - `folder-match-save.spec.ts` 的未保存页面用例先把焦点移到搜索框，再点击新按钮，断言当前选中的 Dev 文件夹树行重新获得焦点并选中。
  - `DESIGN.md` 同步说明标题行新增的定位按钮。
- 验证：按用户要求未编译、未运行测试；`git diff --check` 通过，12 个源码 locale JSON 均可解析、无 BOM、保持 CRLF。

## 更正：定位按钮改为定位网页书签行并居中

- 用户更正：上一版按钮只定位到书签所在文件夹；实际要定位到当前页面对应的具体网页行，并尽量滚到已打开弹窗的目录树中部。
- 实现：
  - `CurrentPageLine.tsx` 的 `onLocateBookmark` 接收具体 `CurrentPageBookmark`（含书签 id 与父目录路径）；按钮改为 `current-page-locate-bookmark`，只在页面已保存时渲染，不再对未保存页面定位到选中文件夹。
  - `PopupPage.tsx` 新增 `locateBookmark`：清除搜索、展开书签路径上的全部目录、写入 `savedBookmarkRevealRef` 并触发复用已久的定位 effect；保存成功后的同一 effect 也一起改为居中聚焦。
  - `PopupTree.tsx` 的 `focusRow` 增加可选 `align` 参数，默认仍是 `auto`，不影响键盘导航；定位书签行传 `center`，虚拟列表按中心对齐滚动。
- 测试：
  - `newcomer-copy.spec.ts` 的已保存用例改为断言网页书签行获得焦点；新增长列表用例断言目标行中心与树滚动容器中心的像素差小于 24px。
  - `folder-match-save.spec.ts` 的未保存用例改为断言不存在定位按钮，保留面包屑同步与搜索清理的验证。
  - `apps/extension/DESIGN.md` 同步更新按钮语义。
- 验证：按用户要求只改源码、未编译、未运行测试；`git diff --check` 通过，改动的 5 个 TS/TSX 文件无 lint 诊断，文件仍为无 BOM UTF-8 且保持 CRLF，构建目录未改动。

## 回归修复：关闭书签栏后仍显示

- 用户反馈：之前修复过“关闭书签栏后新页面先闪白条”的问题，现在关闭设置后书签栏仍然显示。
- 根因：上次为了避免先绘制默认开启的白条，把 host 初始隐藏改成了 `host.hidden = true`，`setBarEnabled()` 也只切换 `hidden`。但 `HOST_STYLES` 给 host 写了 `display:block !important`，而 shadow root 内的 `[hidden] { display:none !important }` 不能命中宿主元素，所以 `hidden` 属性被内联样式覆盖，关闭设置后依旧可见。
- 修复：初始隐藏与 `setBarEnabled()` 都改回内联 `display:none/block !important`，保留“先隐藏，读取设置后再显示”的顺序，因此既不会闪白条，关闭后也能完全不显示。
- 测试：`web-bookmarks-bar.spec.ts` 的关闭断言改为检查 host 的 computed `display === 'none'`，避免再依赖 `hidden` 属性。
- 验证：按用户要求只改源码、未编译、未运行测试；`git diff --check` 通过。
