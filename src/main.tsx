// React 原生控件配合 Sakura 主题，不引入组件库或额外设计系统。
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
// React 根入口使用现代 createRoot。
import { createRoot } from 'react-dom/client';
// 正文按标准 Markdown 展示，默认不执行原始 HTML。
import Markdown from 'react-markdown';
// 图片整体参与差异比较，中文按字词切分，不把整句都算作修改。
import { diffArrays } from 'diff';
// 页面和 CLI 共享节点类型及树遍历逻辑。
import { branchIds, type Branch, type Document, type NodeContent, type Operation, type Proposal } from './document.ts';
// Sakura 提供统一的原生控件外观。
import 'sakura.css/css/sakura.css';
// 仅补充导图布局、差异和对话框样式。
import './style.css';
// 文件版本随每次读取返回，保存时用于避免覆盖外部变更。
type Snapshot = { file: string; revision: string; doc: Document };
// 编辑草稿保持在本地，文件刷新不会丢掉尚未保存的输入。
type Draft = { id?: string; parent: string | null; after?: string; emoji: string; title: string; content: string; note: string; revision: string };
// 连线端点采用场景坐标，不受浏览器滚动位置影响。
type Edge = { key: string; x1: number; y1: number; x2: number; y2: number };
// 对外部 URL 不开放本机图片代理，图片只从当前文档资源目录读取。
const imageUrl = (file: string, source: string) => `/api/image?${new URLSearchParams({ file, src: source })}`;
// 所有请求统一检查 HTTP 失败，错误以页面状态显示，不用静默日志代替。
async function request<T>(url: string, init?: RequestInit): Promise<T> { const response = await fetch(url, init); const value = await response.json(); if (!response.ok) throw new Error(value.error ?? '请求失败'); return value as T; }
// 从首个 Unicode 字素提取可选 emoji，不拆开肤色或家庭组合。
function splitEmoji(title: string) { const first = [...new Intl.Segmenter('zh', { granularity: 'grapheme' }).segment(title)][0]?.segment ?? ''; return /[\p{Extended_Pictographic}\p{Regional_Indicator}]/u.test(first) ? { emoji: first, title: title.slice(first.length).trimStart() } : { emoji: '', title }; }
// 预览保留 Markdown 中的换行与图片；相对资源链接指向受限的本机接口。
function RichText({ text, file }: { text: string; file: string }) { return <Markdown components={{ img: ({ src, alt }) => <img src={imageUrl(file, typeof src === 'string' ? src : '')} alt={alt ?? '图片'} />, a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children}</a> }}>{text}</Markdown>; }
// 图片引用保持为一个比较单位，避免修改文件名时将路径碎片渲染成图片。
function tokens(text: string) { return text.split(/(!\[[^\]]*\]\([^\s)]+\))/g).flatMap(piece => /^!\[/.test(piece) ? [piece] : [...new Intl.Segmenter('zh', { granularity: 'word' }).segment(piece)].map(item => item.segment)); }
// 新旧文字在同一段中交错展示，不创建两份节点或新旧两行。
function InlineDiff({ before, after, file }: { before: string; after: string; file: string }) { return <div className="inline-diff">{diffArrays(tokens(before), tokens(after)).map((part, index) => { const content = part.value.map((value, at) => { const image = value.match(/^!\[([^\]]*)\]\(([^\s)]+)\)$/); return image ? <img key={at} src={imageUrl(file, image[2])} alt={image[1] || '图片'} /> : value; }); return part.added ? <ins key={index}>{content}</ins> : part.removed ? <del key={index}>{content}</del> : <React.Fragment key={index}>{content}</React.Fragment>; })}</div>; }
// 分支卡片显示完整正文，备注在节点内部展开，不增加额外面板。
function NodeCard({ node, proposal, selected, file, collapsed, hasChildren, onSelect, onEdit, onToggle, onDecision }: { node: NodeContent; proposal?: Proposal; selected: boolean; file: string; collapsed: boolean; hasChildren: boolean; onSelect: () => void; onEdit: () => void; onToggle: () => void; onDecision: (type: 'apply' | 'reject') => void }) {
  const [noteOpen, setNoteOpen] = useState(false); // 备注展开状态不写入需求文件。
  const next = proposal?.action === 'update' ? { ...node, ...proposal.changes } : node; const deleted = proposal?.action === 'delete'; const added = proposal?.action === 'add';
  const field = (key: 'title' | 'content' | 'note') => proposal?.action === 'update' && node[key] !== next[key] ? <InlineDiff before={node[key]} after={next[key]} file={file} /> : key === 'title' ? node.title : <RichText text={node[key]} file={file} />;
  return <article data-node={node.id} tabIndex={selected ? 0 : -1} aria-label={`${node.id} ${node.title}`} aria-current={selected ? 'true' : undefined} className={`node ${selected ? 'selected' : ''} ${deleted ? 'deleted' : ''} ${added ? 'added' : ''}`} onClick={onSelect} onFocus={onSelect} onDoubleClick={event => { if (!(event.target as HTMLElement).closest('button,a,summary')) onEdit(); }}>
    {/* 编号与操作放在一行，保持主要内容区紧凑。 */}
    <header className="node-header"><span className="node-id">{node.id}</span><span className="node-actions">{hasChildren && <button aria-label={collapsed ? '展开子节点' : '折叠子节点'} onClick={event => { event.stopPropagation(); onToggle(); }}>{collapsed ? '⊕' : '⊖'}</button>}{(node.note || next.note) && <button aria-label="备注" aria-expanded={noteOpen} onClick={event => { event.stopPropagation(); setNoteOpen(!noteOpen); }}>▤</button>}<button aria-label="编辑节点" onClick={event => { event.stopPropagation(); onEdit(); }}>✎</button></span></header>
    {/* 删除提案对整段加删除样式，新增提案对整卡加绿色样式。 */}
    <h3>{field('title')}</h3>{(node.content || next.content) && <div className="node-content">{field('content')}</div>}
    {/* 备注的修改仍在其原位置显示，并保留独立备注入口。 */}
    {noteOpen && <section className="note" aria-label="备注"><strong>备注</strong>{field('note')}</section>}
    {/* 待审节点始终提供逐节点决定，不把决定递归到孩子。 */}
    {proposal && <footer className="proposal-actions"><span>{deleted ? '删除' : added ? '新增' : '修改'}{proposal.action === 'update' && node.note !== next.note ? ' · 备注' : ''}</span><button onClick={event => { event.stopPropagation(); onDecision('reject'); }}>Reject</button><button className="primary" onClick={event => { event.stopPropagation(); onDecision('apply'); }}>Apply</button></footer>}
  </article>;
}
// 全局只保存文件快照、选择与临时界面状态，不复制一套需求数据库。
function App() {
  const initial = new URLSearchParams(location.search).get('file') ?? ''; // 分享本机 URL 可重新定位同一份文档。
  const [file, setFile] = useState(initial); const [pathInput, setPathInput] = useState(initial); const [snapshot, setSnapshot] = useState<Snapshot>();
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const [selected, setSelected] = useState('N001');
  const [collapsed, setCollapsed] = useState(new Set<string>()); const [draft, setDraft] = useState<Draft>(); const [uploading, setUploading] = useState(false);
  const [zoom, setZoom] = useState(1); const [edges, setEdges] = useState<Edge[]>([]); const [size, setSize] = useState({ width: 0, height: 0 });
  const scene = useRef<HTMLDivElement>(null); const dialog = useRef<HTMLDialogElement>(null); const latest = useRef<Snapshot | undefined>(undefined); const generation = useRef(0); const inFlight = useRef(false);
  // 固定文件切换代次，旧请求回来时不得覆盖另一份文档。
  useEffect(() => {
    const current = ++generation.current; let stopped = false; let fetching = false; latest.current = undefined; setSnapshot(undefined); setCollapsed(new Set()); setError('');
    const refresh = async () => { if (fetching || inFlight.current) return; const revisionAtStart = latest.current?.revision; fetching = true; try { const value = await request<Snapshot>(`/api/doc?${new URLSearchParams({ file })}`); if (!stopped && current === generation.current && !inFlight.current && latest.current?.revision === revisionAtStart) { const changed = latest.current?.revision !== value.revision; latest.current = value; if (changed) { setSnapshot(value); setPathInput(value.file); } } } catch (cause) { if (!stopped) setError(String(cause instanceof Error ? cause.message : cause)); } finally { fetching = false; } };
    void refresh(); const timer = window.setInterval(() => void refresh(), 1500); // 检测 CLI 修改，不需要 watcher 进程或 MCP。
    return () => { stopped = true; clearInterval(timer); };
  }, [file]);
  // 原生 dialog 自带焦点管理与 Escape；关闭时草稿不会被自动保存。
  useEffect(() => { if (draft && !dialog.current?.open) dialog.current?.showModal(); if (!draft && dialog.current?.open) dialog.current?.close(); }, [draft]);
  // 操作完成后更新版本；失败时保留编辑草稿，禁止显示假成功。
  const execute = useCallback(async (operation: Operation, revision = latest.current?.revision) => {
    if (!latest.current || inFlight.current || !revision) return false; inFlight.current = true; setBusy(true); setError('');
    try { const result = await request<Snapshot & { id: string }>(`/api/operation?${new URLSearchParams({ file: latest.current.file })}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ operation, revision }) }); latest.current = result; setSnapshot(result); if (operation.type === 'add') setSelected(result.id); return true; }
    catch (cause) { setError(cause instanceof Error ? cause.message : '保存失败'); return false; }
    finally { inFlight.current = false; setBusy(false); }
  }, []);
  // 编辑从正式内容开始；新增提案没有正式内容时使用提案草稿。
  const edit = useCallback((id: string) => { const value = latest.current; if (!value) return; const proposal = value.doc.proposals[id]; const node = value.doc.nodes.find(item => item.id === id) ?? (proposal?.action === 'add' ? proposal.node : undefined); if (!node) return; setDraft({ id, parent: null, ...splitEmoji(node.title), content: node.content, note: node.note, revision: value.revision }); }, []);
  // 新增子节点或同级节点直接保存，不走 AI 提案。
  const add = useCallback((sibling = false) => {
    const value = latest.current; if (!value) return; let parent: string | null = value.doc.tree?.id ? selected : null; let after: string | undefined;
    if (sibling) { const findParent = (branch: Branch): Branch | undefined => branch.children.some(child => child.id === selected) ? branch : branch.children.map(findParent).find(Boolean); const branch = value.doc.tree ? findParent(value.doc.tree) : undefined; if (!branch) { setError('根节点不能新增同级节点'); return; } parent = branch.id; after = selected; }
    const depth = (branch: Branch | null, id: string, level = 1): number => !branch ? 0 : branch.id === id ? level : Math.max(0, ...branch.children.map(child => depth(child, id, level + 1)));
    if (parent && depth(value.doc.tree, parent) >= 6) { setError('导图最多支持六层'); return; }
    if (parent && !value.doc.nodes.some(node => node.id === parent)) { setError('请先接受父节点的新增提案'); return; }
    setCollapsed(old => { const next = new Set(old); if (parent) next.delete(parent); return next; }); setDraft({ parent, after, emoji: '', title: '', content: '', note: '', revision: value.revision });
  }, [selected]);
  // 删除父节点明确告知全部后代会一并删除，首版不提供撤销。
  const deleteNode = useCallback(async (id: string, proposal = false) => { const value = latest.current; if (!value) return; const title = value.doc.nodes.find(node => node.id === id)?.title ?? id; if (confirm(`删除“${title}”及全部子节点？此操作不可撤销。`)) await execute(proposal ? { type: 'apply', id } : { type: 'delete', id }); }, [execute]);
  // 用于渲染的树加入待新增节点，但不改变正式文档的结构。
  const displayTree = snapshot ? structuredClone(snapshot.doc.tree) : null; const displayNodes = snapshot ? [...snapshot.doc.nodes] : [];
  if (snapshot) for (const proposal of Object.values(snapshot.doc.proposals)) if (proposal.action === 'add') {
    displayNodes.push(proposal.node); const child = { id: proposal.node.id, children: [] }; const locate = (branch: Branch): Branch | undefined => branch.id === proposal.parent ? branch : branch.children.map(locate).find(Boolean);
    if (displayTree) { const parent = locate(displayTree); if (parent) { const index = proposal.after ? parent.children.findIndex(item => item.id === proposal.after) + 1 : parent.children.length; parent.children.splice(index, 0, child); } }
  }
  const root = displayTree ?? (snapshot ? Object.values(snapshot.doc.proposals).find(proposal => proposal.action === 'add' && proposal.parent === null) : undefined); const tree: Branch | null = root && 'node' in root ? { id: root.node.id, children: [] } : root as Branch | null;
  // 用可见顺序做键盘导航，折叠后隐藏的节点不会被误选。
  const visible = (branch: Branch | null): string[] => !branch ? [] : [branch.id, ...(collapsed.has(branch.id) ? [] : branch.children.flatMap(visible))]; const visibleIds = visible(tree);
  useEffect(() => { if (visibleIds.length && !visibleIds.includes(selected)) setSelected(visibleIds[0]); }, [visibleIds.join(','), selected]);
  // 原生键盘操作只在画布焦点中处理，不截获文本框编辑按键。
  const onKeys = (event: React.KeyboardEvent) => {
    if ((event.target as HTMLElement).closest('button,a,input,textarea,select,summary')) return;
    if (event.key === 'Tab') { event.preventDefault(); add(); }
    else if (event.key === 'Enter') { event.preventDefault(); add(true); }
    else if (event.key === 'F2' || event.key === ' ') { event.preventDefault(); edit(selected); }
    else if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); void deleteNode(selected); }
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); const at = visibleIds.indexOf(selected); const id = visibleIds[Math.max(0, Math.min(visibleIds.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1)))]; if (id) { setSelected(id); scene.current?.querySelector<HTMLElement>(`[data-node="${id}"]`)?.focus(); } }
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); setCollapsed(old => { const next = new Set(old); if (event.key === 'ArrowLeft') next.add(selected); else next.delete(selected); return next; }); }
  };
  // ResizeObserver 在长正文、备注展开或图片加载后重新测量连线，不猜测节点高度。
  useLayoutEffect(() => {
    const element = scene.current; if (!element) return; let frame = 0;
    const measure = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { const base = element.getBoundingClientRect(); const next: Edge[] = []; const walk = (branch: Branch) => { if (collapsed.has(branch.id)) return; const from = element.querySelector<HTMLElement>(`[data-node="${branch.id}"]`)?.getBoundingClientRect(); for (const child of branch.children) { const to = element.querySelector<HTMLElement>(`[data-node="${child.id}"]`)?.getBoundingClientRect(); if (from && to) next.push({ key: child.id, x1: (from.right - base.left) / zoom, y1: (from.top + from.height / 2 - base.top) / zoom, x2: (to.left - base.left) / zoom, y2: (to.top + to.height / 2 - base.top) / zoom }); walk(child); } }; if (tree) walk(tree); setEdges(next); setSize({ width: element.offsetWidth, height: element.offsetHeight }); }); };
    const observer = new ResizeObserver(measure); observer.observe(element); element.querySelectorAll('[data-node]').forEach(node => observer.observe(node)); measure(); return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [snapshot?.revision, collapsed, zoom]);
  // 图片上传完成后才插入 Markdown，失败时不留下失效引用。
  const paste = async (event: React.ClipboardEvent<HTMLTextAreaElement>, key: 'content' | 'note') => {
    const files = Array.from(event.clipboardData.items).filter(item => item.kind === 'file' && item.type.startsWith('image/')).map(item => item.getAsFile()).filter((item): item is File => !!item);
    if (!files.length || !draft || !snapshot) return; event.preventDefault(); const target = event.currentTarget; const start = target.selectionStart; const end = target.selectionEnd; const current = draft; setUploading(true); setError('');
    try { const sources: string[] = []; for (const image of files) { const result = await request<{ source: string }>(`/api/image?${new URLSearchParams({ file: snapshot.file })}`, { method: 'POST', headers: { 'Content-Type': image.type }, body: image }); sources.push(`![图片](${result.source})`); } const inserted = `\n${sources.join('\n\n')}\n`; setDraft({ ...current, [key]: current[key].slice(0, start) + inserted + current[key].slice(end) }); requestAnimationFrame(() => { target.focus(); target.setSelectionRange(start + inserted.length, start + inserted.length); }); }
    catch (cause) { setError(cause instanceof Error ? cause.message : '图片保存失败'); } finally { setUploading(false); }
  };
  // 递归布局由 CSS 负责上下排布，React 只表达树，SVG 只负责连线。
  const renderBranch = (branch: Branch): React.ReactNode => { const node = displayNodes.find(item => item.id === branch.id); if (!node || !snapshot) return null; return <div className="branch" key={branch.id}><NodeCard node={node} proposal={snapshot.doc.proposals[node.id]} selected={selected === node.id} file={snapshot.file} collapsed={collapsed.has(node.id)} hasChildren={!!branch.children.length} onSelect={() => setSelected(node.id)} onEdit={() => edit(node.id)} onToggle={() => setCollapsed(old => { const next = new Set(old); if (next.has(node.id)) next.delete(node.id); else next.add(node.id); return next; })} onDecision={type => { if (busy) return; if (type === 'apply' && snapshot.doc.proposals[node.id]?.action === 'delete') void deleteNode(node.id, true); else void execute({ type, id: node.id }); }} />{!collapsed.has(node.id) && !!branch.children.length && <div className="children">{branch.children.map(renderBranch)}</div>}</div>; };
  return <>
    {/* 入口只留文档路径和动作，不增加说明性段落。 */}
    <header className="app-header"><h1>需求导图</h1><form onSubmit={event => { event.preventDefault(); if (busy || draft) return; const path = pathInput.trim(); setFile(path); history.replaceState(null, '', `?${new URLSearchParams({ file: path })}`); }}><input aria-label="Markdown 文件路径" placeholder="Markdown 文件路径" value={pathInput} disabled={busy || !!draft} onChange={event => setPathInput(event.target.value)} /><button disabled={busy || !!draft} type="submit">打开</button></form><span className="file-status">{busy ? '保存中…' : snapshot ? `${snapshot.doc.nodes.length} 节点 · ${Object.keys(snapshot.doc.proposals).length} 提案` : '未打开'}</span></header>
    {/* 工具栏提供鼠标等价入口，快捷键只作为 title 提示。 */}
    <nav className="toolbar" aria-label="导图操作"><strong>{snapshot?.doc.title ?? '需求'}</strong><button title="Tab" disabled={!snapshot || busy} onClick={() => add()}>＋ 子节点</button><button title="Enter" disabled={!tree || busy} onClick={() => add(true)}>＋ 同级</button><button title="F2" disabled={!tree || busy} onClick={() => edit(selected)}>编辑</button><button title="Delete" disabled={!tree || busy} onClick={() => void deleteNode(selected)}>删除</button><span className="spacer" /><button aria-label="缩小" onClick={() => setZoom(old => Math.max(0.4, +(old - 0.1).toFixed(1)))}>−</button><button aria-label="重置缩放" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button><button aria-label="放大" onClick={() => setZoom(old => Math.min(1.6, +(old + 0.1).toFixed(1)))}>＋</button></nav>
    {/* 错误在对话框打开时也显示在对话框内，避免被遮罩挡住。 */}
    {error && !draft && <div role="alert" className="error">{error}</div>}
    <main className="viewport" onKeyDown={onKeys} aria-label="思维导图"><div className="scene-wrap" style={{ width: size.width * zoom || undefined, height: size.height * zoom || undefined }}><div ref={scene} className="scene" style={{ transform: `scale(${zoom})` }}><svg className="connections" width={size.width} height={size.height} aria-hidden="true">{edges.map(edge => <path key={edge.key} d={`M${edge.x1},${edge.y1} C${(edge.x1 + edge.x2) / 2},${edge.y1} ${(edge.x1 + edge.x2) / 2},${edge.y2} ${edge.x2},${edge.y2}`} />)}</svg>{tree ? renderBranch(tree) : snapshot && <button onClick={() => add()}>＋ 根节点</button>}</div></div></main>
    {/* 编辑器使用显式保存，外部文件变化不清空草稿或偷偷覆盖磁盘。 */}
    <dialog ref={dialog} onCancel={event => { if (busy || uploading) event.preventDefault(); }} onClose={() => { if (!busy && !uploading) setDraft(undefined); }}>
      {draft && <form onSubmit={async event => { event.preventDefault(); if (uploading || busy) return; const changes = { title: `${draft.emoji.trim()}${draft.emoji.trim() ? ' ' : ''}${draft.title.trim()}`, content: draft.content, note: draft.note }; const ok = await execute(draft.id ? { type: 'update', id: draft.id, changes } : { type: 'add', parent: draft.parent, after: draft.after, changes }, draft.revision); if (ok) setDraft(undefined); }}>
        <header className="editor-header"><h2>{draft.id ? `编辑 ${draft.id}` : '新增节点'}</h2><button type="button" disabled={busy || uploading} aria-label="关闭编辑" onClick={() => setDraft(undefined)}>×</button></header>
        {error && <div role="alert" className="error">{error}</div>}
        {latest.current && draft.revision !== latest.current.revision && <div role="alert" className="error">文件已更新，当前草稿尚未保存。<button type="button" onClick={() => { if (confirm('重新读取会丢弃当前草稿，是否继续？')) { const id = draft.id; setDraft(undefined); if (id) edit(id); } }}>丢弃草稿并重读</button></div>}
        <fieldset disabled={busy || uploading}><div className="title-fields"><label>Emoji<input aria-label="Emoji" value={draft.emoji} onChange={event => setDraft({ ...draft, emoji: event.target.value })} /></label><label>标题<input autoFocus required value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} /></label></div><label>正文<textarea rows={9} value={draft.content} onChange={event => setDraft({ ...draft, content: event.target.value })} onPaste={event => void paste(event, 'content')} /></label><label>备注<textarea rows={4} value={draft.note} onChange={event => setDraft({ ...draft, note: event.target.value })} onPaste={event => void paste(event, 'note')} /></label></fieldset>
        <footer className="editor-footer"><button type="button" disabled={busy || uploading} onClick={() => setDraft(undefined)}>取消</button><button className="primary" type="submit" disabled={busy || uploading}>{uploading ? '保存图片中…' : busy ? '保存中…' : '保存'}</button></footer>
      </form>}
    </dialog>
  </>;
}
// 只挂载一次，文件读取交由组件生命周期管理。
createRoot(document.getElementById('root')!).render(<App />);
