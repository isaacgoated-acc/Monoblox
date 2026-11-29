  function ensureChrome() {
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
          '<button type="button" class="hamburger-btn" title="Toggle Menu" onclick="toggleSidebar()">' + ICONS.menu + '</button>' +
          '<a href="/index.html" class="brand">' +
            '<img src="/images/Monoblox.png" alt="Monoblox" />' +
          '</a>' +
          '<div class="top-links">' +
            '<a href="/games.html">Discover</a>' +
            '<a href="/catalog.html">Avatar Shop</a>' +
            '<a href="/develop.html">Create</a>' +
            '<a href="/index.html">Monos</a>' +
          '</div>' +
          '<input class="top-search" placeholder="Search" onkeydown="if(event.key===\'Enter\') window.location.href=\'/members.html\'" />' +
        '</div>' +
        '<div id="user-bar" class="nav-right"></div>';
    }

    var cached = getCachedUser();
    renderUserBar(cached);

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
      renderSidebarLinks(sidebar, cached, 0, 0);
    }
  }

  function renderSidebarLinks(sidebar, user, followers, invCount) {
    var path = window.location.pathname;
    var uidParam = user ? ('?id=' + user.id) : '';

    function item(href, matchPath, iconSvg, label, badgeHtml) {
      var activeClass = path.endsWith(matchPath) ? ' active' : '';
      return '<a href="' + href + '" class="nav-item' + activeClass + '">' +
        '<span class="nav-item-left">' + iconSvg + '<span>' + label + '</span></span>' +
        (badgeHtml || '') +
      '</a>';
    }

    var uname = user ? user.username : 'Monobloxian';
    var initial = uname.charAt(0).toUpperCase();
    var followersPill = (followers && followers > 0) ? '<span class="nav-pill-blue">' + followers + '</span>' : '';
    var invPill = (invCount && invCount > 0) ? '<span class="nav-pill-dark">' + invCount + '</span>' : '';
    var adminItem = (user && (user.is_admin || (user.staff_role && user.staff_role !== 'user')))
      ? item('/admin.html', '/admin.html', ICONS.store, 'Admin Panel', '')
      : '';

    sidebar.style.display = 'block';
    sidebar.innerHTML =
      '<a href="/profile.html' + uidParam + '" class="sidebar-profile-row">' +
        '<div class="sidebar-mini-pic">' + initial + '</div>' +
        '<div class="sidebar-username">' + uname + getBadgesHtml(user) + '</div>' +
      '</a>' +
      item('/index.html', '/index.html', ICONS.home, 'Home', '') +
      item('/profile.html' + uidParam, '/profile.html', ICONS.profile, 'Profile', '') +
      item('/members.html', '/members.html', ICONS.friends, 'Friends', followersPill) +
      item('/avatar.html', '/avatar.html', ICONS.avatar, 'Avatar', '') +
      item('/profile.html' + uidParam, '/inventory.html', ICONS.inventory, 'Inventory', invPill) +
      item('/groups.html', '/groups.html', ICONS.groups, 'Groups', '') +
      item('/catalog.html', '/catalog.html', ICONS.store, 'Avatar Shop', '') +
      adminItem;
  }

  window.logoutUser = async function() {
    try { await fetch('/api/logout', { method: 'POST', credentials: 'include' }); } catch (e) {}
    localStorage.removeItem('monoblox_token');
    localStorage.removeItem('monoblox_cached_user');
    window.location.href = '/index.html';
  };

  async function syncNavSession() {
    ensureChrome();
    try {
      var res = await fetch('/api/me');
      if (res.ok) {
        var d = await res.json();
        if (d.user) {
          localStorage.setItem('monoblox_cached_user', JSON.stringify(d.user));
          renderUserBar(d.user);
          var sb = document.getElementById('sidebar');
          if (sb) renderSidebarLinks(sb, d.user, d.followers || 0, (d.inventory || []).length);
        }
      } else if (res.status === 401 || res.status === 403) {
        localStorage.removeItem('monoblox_token');
        localStorage.removeItem('monoblox_cached_user');
        renderUserBar(null);
      }
    } catch (e) {}
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', syncNavSession);
  } else {
    syncNavSession();
  }
})();
  function ensureChrome() {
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
          '<button type="button" class="hamburger-btn" title="Toggle Menu" onclick="toggleSidebar()">' + ICONS.menu + '</button>' +
          '<a href="/index.html" class="brand">' +
            '<img src="/images/Monoblox.png" alt="Monoblox" />' +
          '</a>' +
          '<div class="top-links">' +
            '<a href="/games.html">Discover</a>' +
            '<a href="/catalog.html">Avatar Shop</a>' +
            '<a href="/develop.html">Create</a>' +
            '<a href="/index.html">Monos</a>' +
          '</div>' +
          '<input class="top-search" placeholder="Search" onkeydown="if(event.key===\'Enter\') window.location.href=\'/members.html\'" />' +
        '</div>' +
        '<div id="user-bar" class="nav-right"></div>';
    }

    var cached = getCachedUser();
    renderUserBar(cached);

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
      renderSidebarLinks(sidebar, cached, 0, 0);
    }
  }

  function renderSidebarLinks(sidebar, user, followers, invCount) {
    var path = window.location.pathname;
    var uidParam = user ? ('?id=' + user.id) : '';

    function item(href, matchPath, iconSvg, label, badgeHtml) {
      var activeClass = path.endsWith(matchPath) ? ' active' : '';
      return '<a href="' + href + '" class="nav-item' + activeClass + '">' +
        '<span class="nav-item-left">' + iconSvg + '<span>' + label + '</span></span>' +
        (badgeHtml || '') +
      '</a>';
    }

    var uname = user ? user.username : 'Monobloxian';
    var initial = uname.charAt(0).toUpperCase();
    var followersPill = (followers && followers > 0) ? '<span class="nav-pill-blue">' + followers + '</span>' : '';
    var invPill = (invCount && invCount > 0) ? '<span class="nav-pill-dark">' + invCount + '</span>' : '';
    var adminItem = (user && (user.is_admin || (user.staff_role && user.staff_role !== 'user')))
      ? item('/admin.html', '/admin.html', ICONS.store, 'Admin Panel', '')
      : '';

    sidebar.style.display = 'block';
    sidebar.innerHTML =
      '<a href="/profile.html' + uidParam + '" class="sidebar-profile-row">' +
        '<div class="sidebar-mini-pic">' + initial + '</div>' +
        '<div class="sidebar-username">' + uname + getBadgesHtml(user) + '</div>' +
      '</a>' +
      item('/index.html', '/index.html', ICONS.home, 'Home', '') +
      item('/profile.html' + uidParam, '/profile.html', ICONS.profile, 'Profile', '') +
      item('/members.html', '/members.html', ICONS.friends, 'Friends', followersPill) +
      item('/avatar.html', '/avatar.html', ICONS.avatar, 'Avatar', '') +
      item('/profile.html' + uidParam + '#inventory', '/inventory', ICONS.inventory, 'Inventory', invPill) +
      item('/catalog.html', '/trade', ICONS.trade, 'Trade', '') +
      item('/groups.html', '/groups.html', ICONS.groups, 'Groups', '') +
      item('/develop.html', '/develop.html', ICONS.blog, 'Develop', '') +
      item('/catalog.html', '/catalog.html', ICONS.store, 'Official Store', '') +
      adminItem +
      '<a href="/catalog.html" class="sidebar-btn">Upgrade Now</a>';
  }

  window.initMonobloxPage = async function(requireLogin) {
    ensureChrome();

    try {
      var res = await fetch('/api/me', { credentials: 'include' });
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          localStorage.removeItem('monoblox_cached_user');
          localStorage.removeItem('monoblox_token');
          renderUserBar(null);
          if (requireLogin) window.location.href = '/index.html';
        }
        return null;
      }

      var data = await res.json();
      var u = data.user;
      try { localStorage.setItem('monoblox_cached_user', JSON.stringify(u)); } catch (e) {}

      renderUserBar(u);

      var sidebar = document.getElementById('sidebar');
      if (sidebar) {
        renderSidebarLinks(sidebar, u, data.followers, (data.inventory || []).length);
      }

      return data;
    } catch (err) {
      console.error('Navbar auth check error:', err);
      return null;
    }
  };

  window.logoutUser = async function() {
    localStorage.removeItem('monoblox_cached_user');
    localStorage.removeItem('monoblox_token');
    try { await fetch('/api/logout', { method: 'POST', credentials: 'include' }); } catch (e) {}
    window.location.href = '/index.html';
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function() {
      ensureChrome();
      if (!window._monobloxInitCalled) {
        window._monobloxInitCalled = true;
        window.initMonobloxPage(false);
      }
    });
  } else {
    ensureChrome();
    setTimeout(function() {
      if (!window._monobloxInitCalled) {
        window._monobloxInitCalled = true;
        window.initMonobloxPage(false);
      }
    }, 50);
  }
})();
