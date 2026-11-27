// 内容与操作契约同时服务于浏览器和 CLI，避免两条写入路径产生不同语义。
export type NodeContent = { id: string; title: string; content: string; note: string };
// 标题保留 emoji 原文；界面和 CLI 都可直接输入或清空前置 emoji。
export type Patch = Partial<Omit<NodeContent, 'id'>>;
// 子节点数组的顺序就是导图中的显示顺序。
export type Branch = { id: string; children: Branch[] };
// 新增提案不进入正式树，避免未接受的内容被默认读取为有效需求。
export type Proposal = { action: 'update'; changes: Patch } | { action: 'delete' } | { action: 'add'; parent: string | null; after?: string; node: NodeContent };
// 根节点可为空，以支持删除最后一个分支后重新创建。
export type Document = { title: string; nodes: NodeContent[]; tree: Branch | null; proposals: Record<string, Proposal>; nextId: number };
// 操作使用可序列化的值，页面请求和命令行共用同一个入口。
export type Operation = { type: 'update'; id: string; changes: Patch; propose?: boolean } | { type: 'add'; parent: string | null; after?: string; changes: Patch; propose?: boolean } | { type: 'delete'; id: string; propose?: boolean } | { type: 'apply' | 'reject'; id: string };
// 固定分隔区只在代码围栏外识别，正文中的示例不会被误当作元数据。
const marker = '\n---\n\n# 导图数据\n\n```json\n';
// 仅完整独立行作为备注分界，正文句子中的“备注”不受影响。
const noteMarker = '**备注**';
// 所有错误都给出可供界面直接展示的短句。
function requireThat(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
// 按代码围栏扫描，保留 Markdown 正文及其中的标题示例。
function outsideLines(source: string): { text: string; offset: number }[] {
  const result: { text: string; offset: number }[] = []; // 记录非围栏行的原始位置。
  let fence = ''; let size = 0; let offset = 0; // 允许反引号和波浪号两种围栏。
  for (const text of source.split('\n')) {
    const match = text.match(/^ {0,3}(`{3,}|~{3,})(.*)$/); // 不将缩进代码识别为围栏。
    if (fence) { if (match && match[1][0] === fence && match[1].length >= size && !match[2].trim()) fence = ''; }
    else if (match) { fence = match[1][0]; size = match[1].length; }
    else result.push({ text, offset }); // 只让真实文档行参与节点识别。
    offset += text.length + 1; // 使用字符偏移切片，不改动中文内容。
  }
  requireThat(!fence, 'Markdown 中存在未闭合的代码围栏'); // 拒绝有损重写。
  return result;
}
// 标题和正文使用明确边界，避免序列化后被解释成新的节点或备注区。
function validateNode(node: NodeContent) {
  requireThat(/^N\d{3,}$/.test(node.id), '节点编号格式无效'); // 编号稳定且不因移动而变化。
  requireThat(typeof node.title === 'string' && !!node.title.trim() && !/[\r\n]/.test(node.title), '节点标题不能为空或换行'); // 长文放正文。
  requireThat(typeof node.content === 'string' && typeof node.note === 'string', '节点正文和备注必须是字符串'); // 不隐式转换数据。
  for (const [name, value] of [['正文', node.content], ['备注', node.note]]) {
    const lines = outsideLines(value); // 允许在代码示例内使用保留标志。
    requireThat(!lines.some(line => /^## N\d{3,}(?:\s|$)/.test(line.text) || line.text === '# 导图数据' || line.text === noteMarker), `${name}包含保留标记，请将示例放入代码围栏`);
  }
}
// 验证结构后才允许保存，错误文件绝不被自动修复或覆盖。
export function validate(doc: Document) {
  requireThat(typeof doc.title === 'string' && !!doc.title.trim() && !/[\r\n]/.test(doc.title), '文档标题无效');
  requireThat(Array.isArray(doc.nodes), '节点列表无效'); // 磁盘内容也须通过契约验证。
  requireThat(doc.tree === null || (typeof doc.tree === 'object' && !!doc.tree), '导图根节点必须是对象或 null');
  const ids = new Set<string>(); // 正文编号不允许重复。
  for (const node of doc.nodes) { validateNode(node); requireThat(!ids.has(node.id), `重复节点 ${node.id}`); ids.add(node.id); }
  const seen = new Set<string>(); // 树中每个正文节点只能出现一次。
  const walk = (branch: Branch, depth: number) => {
    requireThat(branch && typeof branch.id === 'string' && Array.isArray(branch.children), '导图结构无效');
    requireThat(depth <= 6, '导图最多支持六层'); // 根节点计为第一层。
    requireThat(ids.has(branch.id) && !seen.has(branch.id), `导图编号无效或重复：${branch.id}`);
    seen.add(branch.id); for (const child of branch.children) walk(child, depth + 1);
  };
  if (doc.tree) walk(doc.tree, 1); // 空文档没有根节点。
  requireThat(seen.size === ids.size, '正文节点与导图结构不一致');
  requireThat(doc.proposals && typeof doc.proposals === 'object' && !Array.isArray(doc.proposals), '提案数据无效');
  const added = new Set<string>(); // 首版新增提案挂在正式节点下，避免父提案未接受的依赖。
  for (const [id, proposal] of Object.entries(doc.proposals)) {
    requireThat(proposal && ['update', 'delete', 'add'].includes(proposal.action), `提案类型无效：${id}`);
    if (proposal.action === 'add') {
      validateNode(proposal.node); requireThat(proposal.node.id === id && !ids.has(id), '新增提案编号无效');
      requireThat(proposal.parent === null ? !doc.tree : ids.has(proposal.parent), '新增提案的父节点不存在');
      if (proposal.after) requireThat(findBranch(doc.tree, proposal.parent)?.children.some(child => child.id === proposal.after), '新增位置不属于指定父节点');
      added.add(id); // 检查新增后是否会超过六层。
      requireThat(proposal.parent === null || depthOf(doc.tree, proposal.parent) < 6, '导图最多支持六层');
    } else {
      const node = doc.nodes.find(item => item.id === id); requireThat(node, `提案节点不存在：${id}`);
      if (proposal.action === 'update') { validatePatch(proposal.changes); validateNode({ ...node, ...proposal.changes }); }
    }
  }
  requireThat(doc.tree !== null || added.size <= 1, '空文档只允许一个根节点提案');
  const max = Math.max(0, ...[...ids, ...added].map(id => Number(id.slice(1)))); // 下一编号单调递增。
  requireThat(Number.isSafeInteger(doc.nextId) && doc.nextId > max, 'nextId 必须大于已有编号');
}
// 只接受真实内容字段，不把未知 JSON 键写入节点。
function validatePatch(patch: Patch) {
  requireThat(patch && typeof patch === 'object' && !Array.isArray(patch), '修改内容必须是对象');
  requireThat(Object.keys(patch).length > 0 && Object.entries(patch).every(([key, value]) => ['title', 'content', 'note'].includes(key) && typeof value === 'string'), '修改仅支持 title、content、note 字符串');
}
// 从普通章节与末尾 JSON 还原同一份文档，不需要额外格式依赖。
export function parse(source: string): Document {
  const normalized = source.replace(/\r\n/g, '\n'); // Windows 文本在写回时统一 LF。
  const lines = outsideLines(normalized); // 元数据围栏本身也会被跳过。
  const heading = lines.find(line => line.text === '# 导图数据' && normalized.slice(Math.max(0, line.offset - 6), line.offset) === '\n---\n\n');
  requireThat(heading, '缺少末尾“导图数据”分隔区');
  const split = heading.offset - 6; // 定位固定分隔符的起点。
  requireThat(normalized.startsWith(marker, split), '导图数据区格式不正确');
  const rest = normalized.slice(split + marker.length); const end = rest.lastIndexOf('\n```');
  requireThat(end >= 0 && !rest.slice(end + 4).trim(), '导图 JSON 后存在未识别内容');
  const meta = JSON.parse(rest.slice(0, end)) as Pick<Document, 'tree' | 'proposals' | 'nextId'>; // JSON 解析错误原样报告，不覆盖源文件。
  const human = normalized.slice(0, split); const humanLines = outsideLines(human);
  const titleLine = humanLines[0]; requireThat(titleLine?.text.startsWith('# '), '第一行必须是文档标题');
  const sections = humanLines.filter(line => /^## N\d{3,} /.test(line.text)); // 只有编号章节代表节点。
  requireThat(!human.slice(titleLine.text.length, sections[0]?.offset ?? human.length).trim(), '文档标题后请直接放节点章节');
  const nodes = sections.map((line, index) => {
    const [, id, title] = line.text.match(/^## (N\d{3,}) (.+)$/)!; // 标题保持原样，包括 emoji。
    const body = human.slice(line.offset + line.text.length + 1, sections[index + 1]?.offset ?? human.length).trim();
    const divider = outsideLines(body).filter(item => item.text === noteMarker); requireThat(divider.length <= 1, `${id}存在重复备注分界`);
    const at = divider[0]?.offset; // 备注分界不吞掉代码示例中的相同文字。
    return { id, title, content: (at === undefined ? body : body.slice(0, at)).trim(), note: at === undefined ? '' : body.slice(at + noteMarker.length).trim() };
  });
  const doc: Document = { title: titleLine.text.slice(2), nodes, tree: meta.tree, proposals: meta.proposals ?? {}, nextId: meta.nextId };
  validate(doc); return doc; // 只返回可安全操作的文档。
}
// 全部机器数据集中在文末，已处理完的提案字段直接省略。
export function serialize(doc: Document): string {
  validate(doc); // 序列化前再检查一次新增和删除造成的结构变化。
  const body = [`# ${doc.title}`, ...doc.nodes.map(node => [`## ${node.id} ${node.title}`, node.content, node.note ? `${noteMarker}\n\n${node.note}` : ''].filter(Boolean).join('\n\n'))].join('\n\n');
  const metadata = { tree: doc.tree, nextId: doc.nextId, ...(Object.keys(doc.proposals).length ? { proposals: doc.proposals } : {}) };
  return `${body}\n${marker}${JSON.stringify(metadata, null, 2)}\n\`\`\`\n`; // 结尾仅一个 JSON 代码块。
}
// 结构查找共用递归实现，六层上限使遍历规模可控。
export function findBranch(tree: Branch | null, id: string | null): Branch | undefined {
  if (!tree || id === null) return undefined; if (tree.id === id) return tree;
  for (const child of tree.children) { const found = findBranch(child, id); if (found) return found; } return undefined;
}
// 深度只用于限制新增节点，不使用正文标题的层级。
function depthOf(tree: Branch | null, id: string, depth = 1): number { if (!tree) return 0; if (tree.id === id) return depth; return Math.max(0, ...tree.children.map(child => depthOf(child, id, depth + 1))); }
// 分支编号用于删除后代和读取指定范围。
export function branchIds(branch: Branch): string[] { return [branch.id, ...branch.children.flatMap(branchIds)]; }
// 生成不与已删除节点复用的稳定编号。
function allocate(doc: Document) { return `N${String(doc.nextId++).padStart(3, '0')}`; }
// 所有操作先复制；失败时调用方持有的原文档完全不变。
export function operate(original: Document, operation: Operation): { doc: Document; id: string } {
  const doc = structuredClone(original); let id = 'id' in operation ? operation.id : ''; // 新增完成后返回分配的编号。
  if (operation.type === 'add') {
    validatePatch(operation.changes); id = allocate(doc); // 在提案创建时分配编号，保证后续审阅定位稳定。
    const node: NodeContent = { id, title: '新节点', content: '', note: '', ...operation.changes };
    const proposal: Proposal = { action: 'add', parent: operation.parent, ...(operation.after ? { after: operation.after } : {}), node };
    doc.proposals[id] = proposal; // 先通过相同的提案校验验证结构约束。
    validate(doc); if (!operation.propose) applyProposal(doc, id);
  } else if (operation.type === 'update') {
    validatePatch(operation.changes); const pending = doc.proposals[id];
    if (pending?.action === 'add' && operation.propose) { pending.node = { ...pending.node, ...operation.changes }; validate(doc); return { doc, id }; } // 允许 AI 修订尚未接受的新增节点。
    if (pending?.action === 'add' && !operation.propose) { // 人工编辑新增提案即接受自己的版本。
      pending.node = { ...pending.node, ...operation.changes }; applyProposal(doc, id);
    } else {
      const node = doc.nodes.find(item => item.id === id); requireThat(node, `节点不存在：${id}`);
      if (operation.propose) doc.proposals[id] = { action: 'update', changes: operation.changes };
      else { Object.assign(node, operation.changes); delete doc.proposals[id]; } // 人工内容覆盖当前节点提案，不影响后代。
    }
  } else if (operation.type === 'delete') {
    requireThat(doc.nodes.some(node => node.id === id) || doc.proposals[id]?.action === 'add', `节点不存在：${id}`);
    if (operation.propose) { requireThat(doc.nodes.some(node => node.id === id), '待新增节点可直接 Reject'); doc.proposals[id] = { action: 'delete' }; }
    else removeBranch(doc, id);
  } else if (operation.type === 'apply') applyProposal(doc, id);
  else { requireThat(doc.proposals[id], '该节点没有待审提案'); delete doc.proposals[id]; } // Reject 不修改正式内容。
  validate(doc); return { doc, id };
}
// 单节点接受；父节点删除是唯一会影响后代的操作。
function applyProposal(doc: Document, id: string) {
  const proposal = doc.proposals[id]; requireThat(proposal, '该节点没有待审提案');
  if (proposal.action === 'delete') { removeBranch(doc, id); return; }
  if (proposal.action === 'update') { const node = doc.nodes.find(item => item.id === id); requireThat(node, '提案节点不存在'); Object.assign(node, proposal.changes); }
  else {
    const branch: Branch = { id, children: [] }; // 只新增当前节点，不自动接受其他提案。
    if (proposal.parent === null) { requireThat(!doc.tree, '文档已有根节点'); doc.tree = branch; }
    else { const parent = findBranch(doc.tree, proposal.parent); requireThat(parent, '父节点不存在'); const at = proposal.after ? parent.children.findIndex(child => child.id === proposal.after) + 1 : parent.children.length; parent.children.splice(at, 0, branch); }
    doc.nodes.push(proposal.node); // 正文保持稳定追加顺序，结构变动不搬动已有章节。
  }
  delete doc.proposals[id];
}
// 删除父分支时，已处理与未处理的全部后代都被移除。
function removeBranch(doc: Document, id: string) {
  const branch = findBranch(doc.tree, id); const ids = new Set(branch ? branchIds(branch) : [id]);
  if (doc.tree?.id === id) doc.tree = null; // 根节点允许删除。
  else { const prune = (node: Branch) => { node.children = node.children.filter(child => !ids.has(child.id)); node.children.forEach(prune); }; if (doc.tree) prune(doc.tree); }
  doc.nodes = doc.nodes.filter(node => !ids.has(node.id)); // 清理正文与树的对应关系。
  for (const [key, proposal] of Object.entries(doc.proposals)) if (ids.has(key) || (proposal.action === 'add' && proposal.parent && ids.has(proposal.parent))) delete doc.proposals[key];
  for (const proposal of Object.values(doc.proposals)) if (proposal.action === 'add' && proposal.after && ids.has(proposal.after)) delete proposal.after; // 被删除的同级锚点不再保留。
}
// 默认读取只返回正式内容，外部工具不会误用未接受的提案。
export function readView(doc: Document, id?: string) {
  const tree = id ? findBranch(doc.tree, id) : doc.tree; requireThat(!id || tree, `节点不存在：${id}`);
  const ids = new Set(tree ? branchIds(tree) : []); return { title: doc.title, tree, nodes: doc.nodes.filter(node => ids.has(node.id)) };
}
