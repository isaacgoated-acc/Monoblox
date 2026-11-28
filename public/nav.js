async function initMonobloxPage(requireLogin) {
  const nav = document.getElementById('navbar');
  nav.innerHTML =
    '<div class="nav-left">' +
      '<a href="/index.html" class="brand">' +
        '<img src="/image/Monoblox.png" alt="Monoblox" onerror="this.style.display=\'none\'" />' +
        '<span>MONOBLOX</span>' +
      '</a>' +
      '<div class="top-links">' +
        '<a href="/games.html">Games</a>' +
        '<a href="/catalog.html">Catalog</a>' +
        '<a href="/avatar.html">Create</a>' +
        '<a href="/index.html">Monos</a>' +
      '</div>' +
      '<input class="top-search" placeholder="Search Monoblox..." onkeydown="if(event.key===\'Enter\') window.location.href=\'/members.html\'" />' +
    '</div>' +
    '<div id="user-bar" class="nav-right">Guest</div>';

  const res = await fetch('/api/me');
  if (!res.ok) {
    if (requireLogin) window.location.href = '/index.html';
    return null;
  }

  const data = await res.json();
  const u = data.user;

  document.getElementById('user-bar').innerHTML =
    '<span><strong>' + u.username + '</strong></span>' +
    '<span class="monos-badge">M$ ' + u.monos + '</span>' +
    '<button class="danger" style="padding:4px 9px; font-size:12px;" onclick="logoutUser()">Logout</button>';

  const sidebar = document.getElementById('sidebar');
  if (sidebar) {
    const adminLink = u.is_admin ? '<a href="/admin.html" style="color:#8e44ad;">⚙ Admin Panel</a>' : '';
    sidebar.innerHTML =
      '<div class="sidebar-user">' + u.username + '</div>' +
      '<a href="/index.html">🏠 Home</a>' +
      '<a href="/members.html">👤 Followers (' + data.followers + ')</a>' +
      '<a href="/avatar.html">👕 Avatar (' + (u.avatar_type || 'R6') + ')</a>' +
      '<a href="/catalog.html">🛍 Catalog</a>' +
      '<a href="/games.html">🎮 Games</a>' +
      adminLink +
      '<a href="/catalog.html" class="sidebar-btn">Upgrade Now</a>';
  }

  return data;
}

async function logoutUser() {
  await fetch('/api/logout', { method: 'POST' });
  window.location.href = '/index.html';
}
