function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

function renderTags(tags = []) {
  return tags.map((tag) => `<span class="tag">#${escapeHtml(tag)}</span>`).join('');
}

export function POSTS_PAGE({ posts = [], series = [], blogDrafts = [] } = {}) {
  const blogCards = blogDrafts.map((draft) => `<article class="card">
    <div class="meta">네이버 블로그 · ${escapeHtml(draft.status)}</div>
    <h2>${escapeHtml(draft.title)}</h2><p class="body">${escapeHtml(draft.body)}</p>
  </article>`).join('');

  const seriesCards = series.map((item) => {
    const parts = posts.filter((post) => post.seriesId === item.id).sort((a, b) => a.partNumber - b.partNumber);
    return `<article class="card"><div class="meta">Threads · ${escapeHtml(item.status)} · ${parts.length}편</div>
      <h2>${escapeHtml(item.title)}</h2><div class="tags">${renderTags(item.tags)}</div>
      ${parts.map((post) => `<section class="part"><div class="meta">${escapeHtml(post.partNumber)}/${parts.length}</div>
        <p class="body">${escapeHtml(post.text)}</p><div class="tags">${renderTags(post.tags)}</div></section>`).join('')}
    </article>`;
  }).join('');

  const individualCards = posts.filter((post) => !post.seriesId).map((post) => `<article class="card">
    <div class="meta">Threads · ${escapeHtml(post.status)}</div><p class="body">${escapeHtml(post.text)}</p>
    <div class="tags">${renderTags(post.tags)}</div></article>`).join('');
  const cards = blogCards + seriesCards + individualCards || '<p class="empty">저장된 초안이 없습니다.</p>';

  return `<!doctype html><html lang="ko"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1"><title>저장된 초안</title>
  <style>
    *{box-sizing:border-box}body{margin:0;background:#faf8f4;color:#292622;font:16px/1.7 system-ui,sans-serif}
    main{max-width:760px;margin:auto;padding:36px 20px 72px}h1{font-size:2rem;line-height:1.2}
    .card{background:white;border:1px solid #e6ded4;border-radius:16px;padding:24px;margin:18px 0}
    .meta{font-size:.82rem;color:#8a7061}.body{white-space:pre-wrap;overflow-wrap:anywhere}
    .part{border-top:1px solid #eee7dd;margin-top:18px;padding-top:18px}.tags{display:flex;gap:6px;flex-wrap:wrap}
    .tag{background:#f6eee7;border-radius:99px;padding:3px 10px;font-size:.8rem}.empty{color:#777}
  </style></head><body><main><h1>저장된 초안</h1>
  <p>현재 연결된 데이터베이스의 초안입니다. 게시 여부와 내용을 확인하세요.</p>${cards}
  </main></body></html>`;
}