(function() {
  function ensureChrome() {
    // 1. Always render the 2018 blue top navbar immediately
    var nav = document.getElementById('navbar');
    if (!nav) {
      nav = document.createElement('div');
      nav.id = 'navbar';
      nav.className = 'navbar';
      document.body.insertBefore(nav, document.body.firstChild);
    }
    if (!nav.innerHTML.trim()) {
      nav.innerHTML =
        '<div class="nav-left">' +
          '<a href="/index.html" class="brand">' +
            '<img src="/images/Monoblox.png" alt="Monoblox" />' +
          '</a>' +
          '<div class="top-links">' +
            '<a href="/games.html">Games</a>' +
            '<a href="/catalog.html">Catalog</a>' +
            '<a href="/avatar.html">Create</a>' +
            '<a href="/index.html">Monos</a>' +
          '</div>' +
          '<input class="top-search" placeholder="Search" onkeydown="if(event.key===\'Enter\') window.location.href=\'/members.html\'" />' +
        '</div>' +
        '<div id="user-bar" class="nav-right">Loading...</div>';
    }

    // 2. Always render the left sidebar immediately on all sub-pages (and when #sidebar exists)
    var isHome = window.location.pathname === '/' || window.location.pathname.endsWith('/index.html');
    var sidebar = document.getElementById('sidebar');
    if (!sidebar && !isHome) {
      var layout = document.querySelector('.layout');
      if (!layout) {
        layout = document.createElement('div');
        layout.className = 'layout';
        var main = document.querySelector('.main-content');
        if (main) {
          main.parentNode.insertBefore(layout, main);
          layout.appendChild(main);
        } else {
          document.body.appendChild(layout);
        }
      }
      sidebar = document.createElement('div');
      sidebar.id = 'sidebar';
      sidebar.className = 'sidebar';
      layout.insertBefore(sidebar, layout.firstChild);
    }

    if (sidebar && !sidebar.innerHTML.trim()) {
      renderSidebarLinks(sidebar, null, 0);
    }
  }

  function renderSidebarLinks(sidebar, user, followers) {
    var path = window.location.pathname;
    function link(href, label) {
      var active = path.endsWith(href) ? ' style="background:#f2f4f5; color:#0074bd; font-weight:800;"' : '';
      return '<a href="' + href + '"' + active + '>' + label + '</a>';
    }

    var uname = user ? user.username : 'Monobloxian';
    var rig = (user && user.avatar_type) ? user.avatar_type : 'R6';
    var isStaff = user && (user.is_admin || (user.staff_role && user.staff_role !== 'user'));
    var adminLink = isStaff ? link('/admin.html', '⚙ Admin Panel') : '';

    sidebar.style.display = 'block';
    sidebar.innerHTML =
      '<div class="sidebar-user">' + uname + '</div>' +
      link('/index.html', '🏠 Home') +
      link('/members.html', '👤 Followers (' + (followers || 0) + ')') +
      link('/avatar.html', '👕 Avatar (' + rig + ')') +
      link('/catalog.html', '🛍 Catalog') +
      link('/games.html', '🎮 Games') +
      adminLink +
      '<a href="/catalog.html" class="sidebar-btn">Upgrade Now</a>';
  }

  window.initMonobloxPage = async function(requireLogin) {
    ensureChrome();

    try {
      var res = await fetch('/api/me', { credentials: 'same-origin' });
      if (!res.ok) {
        var ub = document.getElementById('user-bar');
        if (ub) ub.innerHTML = '<a href="/index.html" style="color:#fff; font-weight:800; text-decoration:none;">Login / Sign Up</a>';
        if (requireLogin) window.location.href = '/index.html';
        return null;
      }

      var data = await res.json();
      var u = data.user;

      var userBar = document.getElementById('user-bar');
      if (userBar) {
        userBar.innerHTML =
          '<span><strong>' + u.username + '</strong></span>' +
          '<span class="monos-badge">M$ ' + Number(u.monos).toLocaleString() + '</span>' +
          '<button type="button" class="danger" style="padding:4px 9px; font-size:12px;" onclick="logoutUser()">Logout</button>';
      }

      var sidebar = document.getElementById('sidebar');
      if (sidebar) {
        renderSidebarLinks(sidebar, u, data.followers);
      }

      return data;
    } catch (err) {
      console.error('Navbar auth check error:', err);
      return null;
    }
  };

  window.logoutUser = async function() {
    await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' });
    window.location.href = '/index.html';
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', ensureChrome);
  } else {
    ensureChrome();
  }
})();
