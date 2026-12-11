// The review desk. Everything here is public code: the database is what refuses non-reviewers.
// Applicant text is only ever set with textContent, never as HTML.
'use strict';
const URL_BASE = 'https://pexjmvvhdzierqzvdeki.supabase.co';
const KEY = 'sb_publishable_LqeYVagh1EsyENMS8_Y72A_Jz3TnY2A';
const STORE = 'lettered.review';
// A front password for the two founders. It keeps passers-by off the sign-in form and protects nothing:
// the emailed code and the reviewer list are what guard applicants.
const GATE = 'lettered.desk';
const PASSWORD = 'lettered';

const $ = (id) => document.getElementById(id);
let session = JSON.parse(localStorage.getItem(STORE) || 'null');
let status = 'received';

const keep = (s) => {
  session = s && { access_token: s.access_token, refresh_token: s.refresh_token };
  if (session) localStorage.setItem(STORE, JSON.stringify(session));
  else localStorage.removeItem(STORE);
};

async function post(path, body, retry = true) {
  const headers = { apikey: KEY, 'Content-Type': 'application/json' };
  if (session) headers.Authorization = `Bearer ${session.access_token}`;
  const res = await fetch(URL_BASE + path, { method: 'POST', headers, body: JSON.stringify(body) });
  if (res.status === 401 && session && retry) {
    await refresh();
    return post(path, body, false);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data && (data.message || data.msg || data.error_description)) || `Error ${res.status}`);
  return data;
}

async function refresh() {
  const res = await fetch(`${URL_BASE}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST',
    headers: { apikey: KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: session.refresh_token }),
  });
  if (!res.ok) { leave(); throw new Error('Signed out. Sign in again.'); }
  keep(await res.json());
}

// Removes files from storage. Reviewers are allowed to delete the files of accounts they delete.
async function removeFiles(paths) {
  for (const [bucket, list] of [['photos', paths.filter((x) => !x.endsWith('/id.jpg'))], ['ids', paths.filter((x) => x.endsWith('/id.jpg'))]]) {
    if (!list.length) continue;
    const res = await fetch(`${URL_BASE}/storage/v1/object/${bucket}`, {
      method: 'DELETE',
      headers: { apikey: KEY, Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefixes: list }),
    });
    if (!res.ok) throw new Error(`Account deleted, but ${list.length} file(s) did not clear. Remove them in Storage.`);
  }
}

const say = (text) => { $('note').textContent = text; };

function leave() {
  keep(null);
  $('list').replaceChildren();
  $('desk').hidden = true;
  $('out').hidden = true;
  $('door').hidden = false;
  $('code').hidden = true;
  $('code').value = '';
  $('go').textContent = 'Send code';
}

const el = (tag, text, cls) => {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (cls) node.className = cls;
  return node;
};

async function photo(path, bucket = 'photos') {
  const data = await post(`/storage/v1/object/sign/${bucket}/${path.split('/').map(encodeURIComponent).join('/')}`, { expiresIn: 3600 });
  const img = el('img');
  img.src = `${URL_BASE}/storage/v1${data.signedURL}`;
  img.alt = '';
  return img;
}

function instagram(handle) {
  const clean = (handle || '').replace(/[^A-Za-z0-9._]/g, '');
  if (!clean) return null;
  const a = el('a', `@${clean}`);
  a.href = `https://instagram.com/${clean}`;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}

function facts(p) {
  const dl = el('dl');
  const rows = [
    ['Sport', p.sport], ['Trains', (p.trains || []).join(', ')], ['Category', (p.categories || []).join(', ')], ['School / team', team(p.affiliations)],
    ['Instagram', instagram(p.instagram)], ['Vouched by', p.vouch_name], ['What are you the best at?', p.answer], ['Song', p.song],
    ['Email', p.email], ['Phone', p.phone], ['Applied', new Date(p.applied_at).toLocaleDateString()],
  ];
  for (const [label, value] of rows) {
    if (!value) continue;
    const dd = el('dd');
    dd.append(value);
    dl.append(el('dt', label), dd);
  }
  return dl;
}

function actions(p, card) {
  const wrap = el('div', '', 'acts');
  const choices = status === 'received' ? [['Accept', 'accepted', ''], ['Reject', 'rejected', 'line']] : [['Back to waiting', 'received', 'line']];
  for (const [label, next, cls] of choices) {
    const button = el('button', label, cls);
    button.onclick = async () => {
      wrap.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      try {
        await post('/rest/v1/rpc/review_decide', { p_user: p.user_id, p_status: next });
        card.remove();
        say('');
        refreshCounts();
        if (!$('list').children.length) $('list').append(el('p', 'Nobody here.', 'muted'));
      } catch (error) {
        wrap.querySelectorAll('button').forEach((b) => { b.disabled = false; });
        say(error.message);
      }
    };
    wrap.append(button);
  }
  return wrap;
}

// Delete an account for good. The details are kept in the Deleted list so a returning applicant is flagged.
function deleter(p, card) {
  const box = el('div', '', 'del');
  const open = el('button', 'Delete account', 'text');
  open.type = 'button';
  const form = el('div', '', 'delform');
  form.hidden = true;
  const why = el('input');
  why.placeholder = 'Reason (kept in the Deleted list)';
  why.maxLength = 500;
  why.setAttribute('aria-label', 'Reason');
  const banLabel = el('label', '', 'ban');
  const ban = el('input');
  ban.type = 'checkbox';
  banLabel.append(ban, ' Ban. Flag them if they apply again.');
  const go = el('button', 'Delete for good');
  go.type = 'button';
  let armed = false;
  go.onclick = async () => {
    if (!armed) { armed = true; go.textContent = 'Tap again. This cannot be undone'; return; }
    go.disabled = true;
    try {
      const paths = await post('/rest/v1/rpc/review_delete_account', { p_user: p.user_id, p_reason: why.value, p_ban: ban.checked });
      card.remove();
      say('Deleted. It is in the Deleted list.');
      refreshCounts();
      await removeFiles(paths || []);
    } catch (error) {
      go.disabled = false; armed = false; go.textContent = 'Delete for good';
      say(error.message);
    }
  };
  form.append(why, banLabel, go);
  open.onclick = () => { form.hidden = !form.hidden; };
  box.append(open, form);
  return box;
}

function team(list) {
  const names = (list || []).map((a) => {
    const base = a.mascot ? `${a.name} ${a.mascot}` : a.name;
    return a.level ? `${base} (${a.level})` : base;
  });
  return names.join('; ');
}

// An application that matched someone we deleted before. The reviewer decides again.
function flag(prior) {
  const lines = prior.map((x) => `Deleted ${new Date(x.deleted_at).toLocaleDateString()}${x.banned ? ', banned' : ''}${x.reason ? `: ${x.reason}` : ''}`);
  return el('p', `Matches an account we deleted before. ${lines.join(' | ')}`, 'flag');
}

// One line per person, oldest request first. Clicking opens the photos, details and the decision.
// The school and team on the row, short: just names, no mascot or level.
function schoolLine(list) {
  return (list || []).map((a) => a.name).filter(Boolean).join(', ');
}

// Accept or reject straight from the row. Both can be undone from the other tabs.
function quick(p, card) {
  const wrap = el('div', '', 'quick');
  const choices = [['accepted', '\u2713', 'Accept'], ['rejected', '\u2715', 'Reject']].filter(([next]) => next !== status);
  for (const [next, mark, label] of choices) {
    const button = el('button', mark, `mark ${next}`);
    button.type = 'button';
    button.title = label;
    button.setAttribute('aria-label', `${label} ${p.name}`);
    button.onclick = async () => {
      wrap.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      try {
        await post('/rest/v1/rpc/review_decide', { p_user: p.user_id, p_status: next });
        card.remove();
        say('');
        refreshCounts();
        if (!$('list').children.length) $('list').append(el('p', 'Nobody here.', 'muted'));
      } catch (error) {
        wrap.querySelectorAll('button').forEach((b) => { b.disabled = false; });
        say(error.message);
      }
    };
    wrap.append(button);
  }
  return wrap;
}

function card(p) {
  const article = el('article');
  const full = `${p.name} ${p.last_name || ''}`.trim();
  article.dataset.name = full.toLowerCase();
  const line = el('div', '', 'line');
  const head = el('button', '', 'row');
  head.type = 'button';
  head.setAttribute('aria-expanded', 'false');
  const who = el('span', '', 'who');
  who.append(el('b', p.prior && p.prior.length ? `${full}, ${p.age}  ·  deleted before` : `${full}, ${p.age}`));
  const gist = [p.sport, schoolLine(p.affiliations)].filter(Boolean).join('  ·  ');
  if (gist) who.append(el('small', gist));
  head.append(who, el('span', new Date(p.applied_at).toLocaleDateString(), 'when'));
  line.append(head, quick(p, article));
  const more = el('div', '', 'more');
  more.hidden = true;
  let built = false;
  head.onclick = () => {
    more.hidden = !more.hidden;
    head.setAttribute('aria-expanded', String(!more.hidden));
    if (built) return;
    built = true;
    const photos = el('div', '', 'photos');
    Promise.all((p.photo_paths || []).map((path) => photo(path)))
      .then((images) => photos.append(...images))
      .catch(() => photos.append(el('p', "Photos didn't load.", 'muted')));
    // No Instagram: the applicant sent a photo ID instead. Shown only here, deleted a week after the decision.
    if (p.id_path) {
      photos.append(el('p', 'Photo ID (no Instagram)', 'muted'));
      photo(p.id_path, 'ids').then((img) => photos.append(img)).catch(() => photos.append(el('p', "ID didn't load.", 'muted')));
    }
    more.append(...(p.prior && p.prior.length ? [flag(p.prior)] : []), photos, facts(p), actions(p, article), deleter(p, article));
  };
  article.append(line, more);
  return article;
}

function filter() {
  const q = $('find').value.trim().toLowerCase();
  let shown = 0;
  for (const a of $('list').querySelectorAll('article')) {
    const hit = !q || a.dataset.name.includes(q);
    a.hidden = !hit;
    if (hit) shown++;
  }
  const none = $('list').querySelector('.none');
  if (none) none.remove();
  if (!shown && q) $('list').append(el('p', 'No one by that name.', 'muted none'));
}
$('find').oninput = filter;

const TAB_NAMES = { received: 'Waiting', accepted: 'Accepted', rejected: 'Rejected', deleted: 'Deleted', reports: 'Reports' };

// Puts a number on each tab. Best effort: the desk works without it.
async function refreshCounts() {
  try {
    const counts = await post('/rest/v1/rpc/review_counts', {});
    document.querySelectorAll('nav button').forEach((b) => {
      const n = counts[b.dataset.status];
      b.textContent = n ? `${TAB_NAMES[b.dataset.status]} ${n}` : TAB_NAMES[b.dataset.status];
    });
  } catch { /* the numbers are a nicety */ }
}

// A report: who, why, the conversation if it was a chat, and what to do about it.
function reportCard(r) {
  const article = el('article');
  const target = `${r.target_name} ${r.target_last_name || ''}`.trim();
  article.dataset.name = `${target} ${r.reporter_name}`.toLowerCase();
  const head = el('button', '', 'row');
  head.type = 'button';
  head.append(el('span', `${target}  ·  ${r.reason}`, 'who'), el('span', new Date(r.created_at).toLocaleDateString(), 'when'));
  const more = el('div', '', 'more');
  more.hidden = true;
  const dl = el('dl');
  const ig = instagram(r.target_instagram);
  for (const [label, value] of [['Reported', target], ['Reported by', r.reporter_name], ['Reason', r.reason], ['Where', r.context], ['Email', r.target_email], ['Instagram', ig]]) {
    if (!value) continue;
    const dd = el('dd');
    dd.append(value);
    dl.append(el('dt', label), dd);
  }
  more.append(dl);
  if ((r.chat || []).length) {
    const chat = el('div', '', 'chat');
    for (const m of r.chat) chat.append(el('p', `${m.from === 'reporter' ? r.reporter_name : target}: ${m.body}`, m.from === 'reported' ? 'theirs' : ''));
    more.append(chat);
  }
  const acts = el('div', '', 'acts');
  for (const [label, next, cls] of [['Mark actioned', 'actioned', ''], ['Dismiss', 'dismissed', 'line']]) {
    const b = el('button', label, cls);
    b.type = 'button';
    b.onclick = async () => {
      acts.querySelectorAll('button').forEach((x) => { x.disabled = true; });
      try {
        await post('/rest/v1/rpc/review_resolve_report', { p_id: r.id, p_status: next });
        article.remove();
        say('');
        refreshCounts();
      } catch (error) {
        acts.querySelectorAll('button').forEach((x) => { x.disabled = false; });
        say(error.message);
      }
    };
    acts.append(b);
  }
  more.append(acts, deleter({ user_id: r.target_id }, article));
  head.onclick = () => { more.hidden = !more.hidden; };
  article.append(head, more);
  return article;
}

function deletedCard(d) {
  const article = el('article');
  const full = `${d.name || ''} ${d.last_name || ''}`.trim() || d.email || 'Unknown';
  article.dataset.name = `${full} ${d.email || ''}`.toLowerCase();
  const head = el('button', '', 'row');
  head.type = 'button';
  head.append(el('span', d.banned ? `${full}  ·  banned` : full, 'who'), el('span', new Date(d.deleted_at).toLocaleDateString(), 'when'));
  const more = el('div', '', 'more');
  more.hidden = true;
  const dl = el('dl');
  const ig = instagram(d.instagram);
  for (const [label, value] of [['Reason', d.reason], ['Deleted by', d.deleted_by], ['Email', d.email], ['Phone', d.phone], ['Instagram', ig],
    ['Birthday', d.birthdate], ['Sport', d.sport], ['School / team', team(d.affiliations)], ['Status then', d.status]]) {
    if (!value) continue;
    const dd = el('dd');
    dd.append(value);
    dl.append(el('dt', label), dd);
  }
  more.append(dl);
  head.onclick = () => { more.hidden = !more.hidden; };
  article.append(head, more);
  return article;
}

async function load(next = status) {
  status = next;
  document.querySelectorAll('nav button').forEach((b) => b.setAttribute('aria-current', String(b.dataset.status === status)));
  say('');
  $('find').value = '';
  $('list').replaceChildren();
  try {
    const rows = next === 'deleted' ? await post('/rest/v1/rpc/review_deleted', {})
      : next === 'reports' ? await post('/rest/v1/rpc/review_reports', {})
      : await post('/rest/v1/rpc/review_queue', { p_status: next });
    if (next !== status) return; // another tab was picked while this one loaded
    $('door').hidden = true;
    $('desk').hidden = false;
    $('out').hidden = false;
    refreshCounts();
    $('list').replaceChildren(...(rows.length ? rows.map(next === 'deleted' ? deletedCard : next === 'reports' ? reportCard : card) : [el('p', 'Nobody here.', 'muted')]));
  } catch (error) {
    if (error.message === 'not a reviewer') { leave(); say("That address isn't on the list."); }
    else say(error.message);
  }
}

$('signin').onsubmit = async (event) => {
  event.preventDefault();
  const email = $('email').value.trim().toLowerCase();
  const code = $('code').value.trim();
  $('go').disabled = true;
  say('');
  try {
    if ($('code').hidden) {
      await post('/auth/v1/otp', { email, create_user: true });
      $('code').hidden = false;
      $('go').textContent = 'Open';
      $('code').focus();
    } else {
      keep(await post('/auth/v1/verify', { type: 'email', email, token: code }));
      await load('received');
    }
  } catch (error) {
    say(error.message);
  }
  $('go').disabled = false;
};

$('out').onclick = () => { leave(); say(''); };
document.querySelectorAll('nav button').forEach((b) => { b.onclick = () => load(b.dataset.status); });

const enter = () => {
  $('gate').hidden = true;
  if (session) load();
  else leave();
};

$('unlock').onsubmit = (event) => {
  event.preventDefault();
  if ($('pass').value.trim().toLowerCase() !== PASSWORD) return say("That isn't it.");
  localStorage.setItem(GATE, '1');
  say('');
  enter();
};

if (localStorage.getItem(GATE) === '1') enter();
else $('gate').hidden = false;
