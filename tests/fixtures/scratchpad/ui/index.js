export function mount(element, context) {
  const root = element.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = `
    section { flex: 1; display: flex; flex-direction: column; padding: 24px; gap: 16px; }
    h1 { margin: 0; font-size: 20px; }
    textarea {
      flex: 1; min-height: 180px; padding: 16px; resize: none; font: inherit;
      background: var(--surface); color: inherit; border: 1px solid var(--line); border-radius: 12px;
    }
  `;
  const page = document.createElement('section');
  const title = document.createElement('h1');
  const note = document.createElement('textarea');
  page.append(title, note);
  root.append(style, page);
  function updatePage({ locale }) {
    const zh = locale === 'zh-CN';
    title.textContent = zh ? '便签' : 'Scratchpad';
    note.setAttribute('aria-label', title.textContent);
    note.placeholder = zh ? '在这里写下临时笔记' : 'Write a temporary note';
  }
  updatePage(context);
  return {
    updatePage,
    unmount() {
      root.replaceChildren();
    },
  };
}
