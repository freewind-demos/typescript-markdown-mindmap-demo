# Markdown 需求导图 Demo

## 简介

使用 Vite、原生 React 和 Sakura.css，把一份 Markdown 需求文档显示为可编辑的思维导图。人直接编辑，外部 AI 使用 CLI 直接修改或提交逐节点审阅提案，不需要内置模型、聊天记录或 MCP。

项目独立实现，没有复制相邻或同类 Demo。SVG 仅绘制连线，React 渲染节点；正文使用 react-markdown，文字差异使用 diff，未使用 shadcn 或 Base UI。

## 快速开始

### 环境要求

Node.js 22.12+，pnpm。

### 运行

```bash
pnpm install
pnpm run dev
```

打开终端显示的 Vite 地址，默认读取 `examples/requirements.md`。界面路径框可切换到其他 Markdown；也可以使用 `?file=绝对路径`。多个页面可以各自打开不同文档。

不自动打开浏览器，不需要连接任何模型服务。

生产运行：

```bash
pnpm run build
pnpm start
```

打开 `http://localhost:3000`。文件接口仅允许本机访问，Vite 即使使用 `--host` 也不会把本机文档接口开放给局域网机器。

### CLI

命令在此 Demo 目录执行，`--file` 可指定任何 Markdown 路径；不依赖一个全局当前文档。命令无需页面或服务器运行。

```bash
# 新建文档，不覆盖已有文件。
pnpm cli init --file /tmp/requirements.md --title '产品需求'

# 读取全部正式内容；待审提案默认不会混入结果。
pnpm cli read --file /tmp/requirements.md

# 为根节点增加孩子，直接修改是默认行为。
pnpm cli add --file /tmp/requirements.md --parent N001 --title '🔐 登录' --content '首版支持邮箱验证码登录。'

# 使用 read 返回的编号读取一个分支。
pnpm cli read --file /tmp/requirements.md --id N002

# 提交修改提案，不改变正式内容。
pnpm cli update --file /tmp/requirements.md --id N002 --content '首版支持邮箱验证码登录，不提供密码登录。' --propose

# 读取待审内容。
pnpm cli read --file /tmp/requirements.md --proposals

# 单节点接受或拒绝。
pnpm cli apply --file /tmp/requirements.md --id N002
pnpm cli reject --file /tmp/requirements.md --id N002

# 多行和特殊字符也可以用 JSON 参数传递。
pnpm cli update --file /tmp/requirements.md --id N002 --data '{"title":"📧 邮箱登录","content":"第一段\n\n第二段","note":"待讨论验证码有效期。"}'

# 删除提案；真正接受时会删除整个分支。
pnpm cli delete --file /tmp/requirements.md --id N002 --propose
```

`apply` 与 `reject` 示例是两种选择，不能先接受后再拒绝同一份提案。所有命令输出 JSON，失败使用非零退出码。使用 `pnpm --silent cli ...` 可以隐藏 pnpm 的脚本启动信息。

`update` 支持 `--title`、`--content`、`--note`；省略字段保持不变，空字符串清空正文或备注。emoji 作为 title 的可选前缀保存，界面中有独立 emoji 输入框。`add --after Nxxx` 可指定同级插入位置，省略时追加到最后。新建根节点时省略 `--parent`。

### 界面操作

点击选择节点，双击或点击编辑按钮打开编辑器。正文完整显示并自动换行；备注通过 ▤ 展开。编辑器的正文、备注框都支持粘贴一张或多张剪贴板图片。保存后立即写回文件，取消只丢弃当前草稿。

画布节点获得焦点时：

- `Tab`：新增子节点。
- `Enter`：新增同级节点。
- `F2` / 空格：编辑当前节点。
- `Delete` / `Backspace`：删除当前节点及后代，先进行危险确认。
- 上 / 下方向键：选择前一个或后一个可见节点。
- 左 / 右方向键：折叠或展开当前节点。
- `Escape`：关闭编辑器，不保存草稿。

鼠标工具栏提供等价的新增、编辑、删除和缩放操作。首版不提供文档 Undo / Redo；输入框自身仍保留浏览器原生的文字撤销能力。

## 注意事项

- 最大六层，根节点计第一层，只支持一种从左到右的树形布局。
- 删除父节点后，所有后代和相关提案一起删除，包括已经接受过修改的孩子。
- Apply / Reject 不递归处理子节点。人工保存当前节点后，以人工内容为准，并清除该节点提案。
- 每个节点只保留一份提案，新提案替换旧提案；新增提案需挂到已存在的正式父节点，先接受父节点再新增它的孩子。
- 页面每 1.5 秒检测 CLI 修改。编辑期间不会自动覆盖草稿；磁盘版本变化时拒绝保存，需要明确丢弃草稿重读，不提供自动合并。
- 正文、备注支持标准 Markdown，但不能在代码围栏外使用工具保留的编号章节标题、独立 `**备注**` 或 `# 导图数据`；需要展示这些语法时放入代码围栏。
- 图片存放在文档同名资源目录，例如 `a.md` 对应 `a.assets/`。Markdown 使用相对路径，复制文档时一并复制资源目录。
- 删除图片引用或取消编辑不会自动删除已上传的图片文件，避免误删仍被引用的资源。支持 PNG、JPEG、WebP、GIF、AVIF；单次图片请求最多 20 MB。不自动下载远程图片。
- CLI 和页面的写入使用同一文档目录锁与原子替换。进程被强制杀死可能留下 `a.md.lock` 目录；确认没有写入进程后才手动移除。其他编辑器不遵守锁，工具会尽力检测，但无法保证任意外部程序同时写入时没有竞争。
- 待审提案会随 Markdown 保存在 Git 中；是否提交未处理提案由用户决定，不会自动接受或丢弃。

## 教程

### 文件结构

普通需求内容放前面，节点使用同一层级的短标题。节点编号不会因改名和移动而改变；正文与图片放标题下方，独立一行 `**备注**` 后是备注。备注标记后没有冒号。

````markdown
# 产品需求

## N001 💬 需求讨论

这里是完整节点正文，可以是长段落、列表或图片。

![草图](requirements.assets/sketch.png)

**备注**

这里是独立备注。

## N002 修改方式

默认直接修改，明确要求时提交提案。

---

# 导图数据

```json
{
  "tree": {
    "id": "N001",
    "children": [{ "id": "N002", "children": [] }]
  },
  "nextId": 3
}
```
````

导图父子关系和同级顺序只由末尾 `tree` 决定，正文章节位置不承担关系含义。正文按稳定的追加顺序保存，结构变化不需要大段移动文字。`nextId` 保证删除节点后不复用旧编号。

### 提案结构

末尾 JSON 的可选 `proposals` 字段保存临时数据，key 是节点编号：

```json
{
  "N002": { "action": "update", "changes": { "content": "新的正文", "note": "新的备注" } },
  "N003": { "action": "delete" },
  "N004": {
    "action": "add",
    "parent": "N001",
    "after": "N002",
    "node": { "id": "N004", "title": "新节点", "content": "正文", "note": "" }
  }
}
```

修改提案只保存建议值，旧内容来自正式节点；diff 在页面实时计算，不保存重复差异。新增提案未接受前不进入正式正文或结构树。所有提案处理完后省略 `proposals`，不删除永久的导图结构。

### 核心实现

- `src/document.ts`：纯函数解析、验证、序列化与节点操作；页面和 CLI 共用契约。
- `store.ts`：文档锁、版本检查、原子写入与同名 `.assets` 资源管理。
- `cli.ts`：Node 标准库参数解析和 JSON 输出。
- `server.ts` / `vite.config.ts`：开发和生产共享的本机文件接口。
- `src/main.tsx`：原生 React 编辑器、Markdown 正文、原句内 diff、图片粘贴、快捷键和 SVG 连线。
- `src/style.css`：在 Sakura 基础上补充导图布局及审阅状态。

这里没有内置 AI；外部工具使用 CLI 读取结论、提交修改，再自行整理到 agent-team 等系统。
