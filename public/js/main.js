// ===== Jewels by Iram - Main JavaScript =====

// Get CSRF token from meta tag
function getCsrfToken() {
  var meta = document.querySelector('meta[name="csrf-token"]');
  return meta ? meta.getAttribute('content') : '';
}

var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ----- Header: shrink after scrolling, hide on scroll down, show on scroll up -----
(function () {
  var header = document.getElementById('navbar');
  var backToTop = document.getElementById('backToTop');
  var lastY = window.scrollY;
  var ticking = false;
  function update() {
    var y = window.scrollY;
    if (header) {
      header.classList.toggle('scrolled', y > 40);
      var goingDown = y > lastY + 4;
      var goingUp = y < lastY - 4;
      if (goingDown && y > 260 && !document.body.classList.contains('menu-open')) header.classList.add('is-hidden');
      else if (goingUp || y < 120) header.classList.remove('is-hidden');
      document.body.classList.toggle('header-shown', !header.classList.contains('is-hidden') && y > 40);
    }
    if (backToTop) backToTop.classList.toggle('visible', y > 700);
    lastY = y;
    ticking = false;
  }
  window.addEventListener('scroll', function () {
    if (!ticking) { window.requestAnimationFrame(update); ticking = true; }
  }, { passive: true });
  update();
})();

document.addEventListener('DOMContentLoaded', function () {
  // ----- Mobile menu -----
  var navToggle = document.getElementById('navToggle');
  var drawer = document.getElementById('navLinks');
  var header = document.getElementById('navbar');
  if (navToggle && drawer) {
    navToggle.addEventListener('click', function () {
      var open = !drawer.classList.contains('active');
      drawer.classList.toggle('active', open);
      document.body.classList.toggle('menu-open', open);
      if (header) header.classList.toggle('menu-open', open);
      navToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      drawer.setAttribute('aria-hidden', open ? 'false' : 'true');
    });
    drawer.addEventListener('click', function (e) {
      if (e.target.closest('a')) {
        drawer.classList.remove('active');
        document.body.classList.remove('menu-open');
        if (header) header.classList.remove('menu-open');
        navToggle.setAttribute('aria-expanded', 'false');
      }
    });
  }

  // ----- Hero slideshow -----
  var slides = document.querySelectorAll('.lux-hero-slide');
  var dots = document.querySelectorAll('.lux-hero-dots i');
  if (slides.length > 1 && !reduceMotion) {
    var current = 0;
    setInterval(function () {
      slides[current].classList.remove('is-active');
      if (dots[current]) dots[current].classList.remove('is-active');
      current = (current + 1) % slides.length;
      var img = slides[current].querySelector('img');
      if (img) img.loading = 'eager';
      slides[current].classList.add('is-active');
      if (dots[current]) dots[current].classList.add('is-active');
    }, 6500);
  }

  // ----- Fade product photos in once loaded -----
  document.querySelectorAll('.lux-img-main').forEach(function (img) {
    if (img.complete && img.naturalWidth) img.classList.add('is-loaded');
    else {
      img.addEventListener('load', function () { img.classList.add('is-loaded'); });
      img.addEventListener('error', function () { img.classList.add('is-loaded'); });
    }
  });

  // ----- Stagger cards inside grids so rows ripple in -----
  document.querySelectorAll('.lux-grid').forEach(function (grid) {
    var cols = getComputedStyle(grid).gridTemplateColumns.split(' ').length || 2;
    Array.prototype.forEach.call(grid.children, function (card, i) {
      card.style.setProperty('--d', ((i % cols) * 90) + 'ms');
    });
  });

  // ----- Reveal on scroll -----
  var revealElements = document.querySelectorAll('.reveal-up, .reveal-left, .reveal-right');
  if (revealElements.length > 0 && 'IntersectionObserver' in window && !reduceMotion) {
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add('revealed');
          observer.unobserve(entry.target);
        }
      });
    // threshold 0 (any pixel visible) rather than a percentage: tall sections
    // such as a 100+ product grid can never be 15% on screen at once.
    }, { threshold: 0, rootMargin: '0px 0px -8% 0px' });
    revealElements.forEach(function (el) { observer.observe(el); });
  } else {
    revealElements.forEach(function (el) { el.classList.add('revealed'); });
  }

  // ----- Parallax images -----
  var parallax = document.querySelectorAll('[data-parallax]');
  if (parallax.length && !reduceMotion) {
    var pTick = false;
    var runParallax = function () {
      var vh = window.innerHeight;
      parallax.forEach(function (el) {
        var r = el.parentElement.getBoundingClientRect();
        if (r.bottom < -100 || r.top > vh + 100) return;
        var speed = parseFloat(el.getAttribute('data-parallax')) || 0.1;
        var offset = (r.top + r.height / 2 - vh / 2) * speed;
        el.style.transform = 'translate3d(0,' + offset.toFixed(1) + 'px,0)';
      });
      pTick = false;
    };
    window.addEventListener('scroll', function () {
      if (!pTick) { window.requestAnimationFrame(runParallax); pTick = true; }
    }, { passive: true });
    runParallax();
  }

  // ----- Pinned horizontal scroll: vertical scrolling moves the row sideways -----
  document.querySelectorAll('[data-hscroll]').forEach(function (section) {
    if (reduceMotion) return;
    var track = section.querySelector('.lux-hscroll-track');
    var bar = section.querySelector('[data-hscroll-bar]');
    var indexEl = section.querySelector('[data-hscroll-index]');
    var cards = track ? track.querySelectorAll('.lux-cat') : [];
    var counted = track ? track.querySelectorAll('.lux-cat:not(.lux-cat-all)').length : 0;
    var pin = section.querySelector('.lux-hscroll-pin');
    var lastWidth = window.innerWidth;
    if (!track || !cards.length) return;
    section.classList.add('is-pinned');
    track.removeAttribute('data-drag-scroll');
    var distance = 0, sectionTop = 0, scrollSpan = 1, viewW = window.innerWidth;
    var cardCentres = [];
    var target = 0, current = 0, running = false;

    // Layout is read only here (on load / width change), never while scrolling.
    var measure = function () {
      track.style.transform = 'none';
      viewW = window.innerWidth;
      distance = Math.max(0, track.scrollWidth - track.parentElement.clientWidth);
      section.style.height = (pin.clientHeight + distance) + 'px';
      sectionTop = section.getBoundingClientRect().top + window.scrollY;
      scrollSpan = Math.max(1, section.offsetHeight - pin.clientHeight);
      var trackLeft = track.getBoundingClientRect().left;
      cardCentres = Array.prototype.map.call(cards, function (c) {
        var r = c.getBoundingClientRect();
        return r.left - trackLeft + r.width / 2 + trackLeft;
      });
      target = readProgress();
      current = target;
      render();
    };
    var readProgress = function () {
      return Math.min(1, Math.max(0, (window.scrollY - sectionTop) / scrollSpan));
    };
    var lastIndex = -1;
    var render = function () {
      var x = -distance * current;
      track.style.transform = 'translate3d(' + x.toFixed(2) + 'px,0,0)';
      if (bar) bar.style.transform = 'scaleX(' + current.toFixed(4) + ')';
      if (indexEl) {
        var n = 1 + Math.round(current * (counted - 1));
        if (n !== lastIndex) { indexEl.textContent = String(n).padStart(2, '0'); lastIndex = n; }
      }
      // Gentle zoom-out as each photo nears the centre of the screen
      for (var k = 0; k < cards.length; k++) {
        var centre = (cardCentres[k] + x) / viewW;
        var sc = 1 + Math.min(0.1, Math.abs(centre - 0.5) * 0.14);
        cards[k].style.setProperty('--s', sc.toFixed(4));
      }
    };
    // Each frame moves a fraction of the way to where the scroll says it should
    // be, so the row glides and settles instead of jumping with every scroll tick.
    var tick = function () {
      var diff = target - current;
      if (Math.abs(diff) < 0.0004) { current = target; render(); running = false; return; }
      current += diff * 0.14;
      render();
      requestAnimationFrame(tick);
    };
    window.addEventListener('scroll', function () {
      target = readProgress();
      if (!running) { running = true; requestAnimationFrame(tick); }
    }, { passive: true });
    // Phones fire resize when the address bar slides in/out; only re-measure
    // when the width really changes, so the page does not jump.
    window.addEventListener('resize', function () {
      if (window.innerWidth !== lastWidth) { lastWidth = window.innerWidth; measure(); }
    });
    window.addEventListener('load', measure);
    measure();
  });

  // ----- Drag to scroll horizontal rails with the mouse -----
  document.querySelectorAll('[data-drag-scroll]').forEach(function (rail) {
    var down = false, startX = 0, startLeft = 0, moved = false;
    rail.addEventListener('mousedown', function (e) {
      down = true; moved = false; startX = e.pageX; startLeft = rail.scrollLeft;
    });
    window.addEventListener('mouseup', function () {
      if (!down) return;
      down = false;
      setTimeout(function () { rail.classList.remove('is-dragging'); }, 0);
    });
    rail.addEventListener('mousemove', function (e) {
      if (!down) return;
      var dx = e.pageX - startX;
      if (Math.abs(dx) > 5) { moved = true; rail.classList.add('is-dragging'); }
      if (moved) { e.preventDefault(); rail.scrollLeft = startLeft - dx; }
    });
    rail.addEventListener('dragstart', function (e) { e.preventDefault(); });
  });

  // ----- Rail arrows -----
  document.querySelectorAll('[data-rail-prev], [data-rail-next]').forEach(function (btn) {
    var name = btn.getAttribute('data-rail-prev') || btn.getAttribute('data-rail-next');
    var rail = document.querySelector('[data-rail="' + name + '"]');
    if (!rail) return;
    btn.addEventListener('click', function () {
      var dir = btn.hasAttribute('data-rail-next') ? 1 : -1;
      rail.scrollBy({ left: dir * rail.clientWidth * 0.8, behavior: 'smooth' });
    });
  });

  // ----- Shop: 2 or 3 per row on phones -----
  var grid = document.getElementById('shopGrid');
  document.querySelectorAll('.lux-view-toggle button').forEach(function (btn) {
    btn.addEventListener('click', function () {
      document.querySelectorAll('.lux-view-toggle button').forEach(function (b) { b.classList.remove('is-active'); });
      btn.classList.add('is-active');
      if (grid) grid.classList.toggle('cols-3', btn.getAttribute('data-cols') === '3');
    });
  });

  // ----- Product gallery: swipe, thumbs, dots, hover zoom -----
  var gMain = document.getElementById('galleryMain');
  if (gMain) {
    var gSlides = gMain.querySelectorAll('.lux-gallery-slide');
    var gThumbs = document.querySelectorAll('.lux-gallery-thumbs .thumb');
    var gDots = document.querySelectorAll('.lux-gallery-dots i');
    var setActive = function (i) {
      gThumbs.forEach(function (t, k) { t.classList.toggle('active', k === i); });
      gDots.forEach(function (d, k) { d.classList.toggle('is-active', k === i); });
    };
    gThumbs.forEach(function (t) {
      t.addEventListener('click', function () {
        var i = parseInt(t.getAttribute('data-go'), 10);
        gMain.scrollTo({ left: gMain.clientWidth * i, behavior: 'smooth' });
        setActive(i);
      });
    });
    var gTick = false;
    gMain.addEventListener('scroll', function () {
      if (gTick) return;
      gTick = true;
      requestAnimationFrame(function () {
        setActive(Math.round(gMain.scrollLeft / gMain.clientWidth));
        gTick = false;
      });
    }, { passive: true });
    if (window.matchMedia('(hover: hover) and (min-width: 861px)').matches) {
      gSlides.forEach(function (slide) {
        slide.addEventListener('mouseenter', function () { slide.classList.add('is-zoom'); });
        slide.addEventListener('mouseleave', function () { slide.classList.remove('is-zoom'); });
        slide.addEventListener('mousemove', function (e) {
          var r = slide.getBoundingClientRect();
          slide.style.setProperty('--zx', ((e.clientX - r.left) / r.width * 100) + '%');
          slide.style.setProperty('--zy', ((e.clientY - r.top) / r.height * 100) + '%');
        });
      });
    }
  }

  // ----- Product page: sticky "Add to Bag" bar once the main button scrolls away -----
  var buyBar = document.getElementById('buyBar');
  var buyBlock = document.querySelector('.lux-pdp-buy');
  if (buyBar && buyBlock && 'IntersectionObserver' in window) {
    new IntersectionObserver(function (entries) {
      var show = !entries[0].isIntersecting && entries[0].boundingClientRect.top < 0;
      buyBar.classList.toggle('is-visible', show);
      document.body.classList.toggle('buybar-on', show);
    }).observe(buyBlock);
  }

  // ----- Back to top -----
  var backToTop = document.getElementById('backToTop');
  if (backToTop) {
    backToTop.addEventListener('click', function () {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }
});

// Add to cart function
function addToCart(productId, quantity) {
  quantity = quantity || 1;
  fetch('/api/cart/add', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': getCsrfToken() },
    body: JSON.stringify({ productId: productId, quantity: parseInt(quantity) })
  })
  .then(function(response) { return response.json(); })
  .then(function(data) {
    if (data.success) {
      updateCartBadge(data.cartCount);
      showToast('Added to your bag!');
    } else {
      showToast(data.error || 'Failed to add to cart');
    }
  })
  .catch(function() {
    showToast('Something went wrong. Please try again.');
  });
}

// Update cart badge
function updateCartBadge(count) {
  var badge = document.getElementById('cartBadge');
  if (badge) {
    badge.textContent = count;
    badge.style.display = count > 0 ? 'flex' : 'none';
  }
}

// Toast notification
function showToast(message) {
  var toast = document.getElementById('toast');
  var toastMsg = document.getElementById('toastMessage');
  if (toast && toastMsg) {
    toastMsg.textContent = message;
    toast.classList.add('show');
    setTimeout(function() {
      toast.classList.remove('show');
    }, 3000);
  }
}

// Escape HTML to prevent XSS
function escapeHtml(text) {
  var div = document.createElement('div');
  div.appendChild(document.createTextNode(text));
  return div.innerHTML;
}

// Free delivery threshold nudge, used on the cart and checkout pages
var FREE_DELIVERY_THRESHOLD = 150;
var DELIVERY_FEE = 14; // keep in step with utils/delivery.js
function deliveryFeeFor(subtotal) {
  return subtotal > 0 && subtotal < FREE_DELIVERY_THRESHOLD ? DELIVERY_FEE : 0;
}

function renderFreeDeliveryMessage(elementId, total) {
  var el = document.getElementById(elementId);
  if (!el) return;

  if (total <= 0) {
    el.innerHTML = '';
    return;
  }

  var remaining = FREE_DELIVERY_THRESHOLD - total;
  if (remaining > 0) {
    el.innerHTML = '<i class="fas fa-truck"></i> Add AED ' + remaining.toFixed(2) + ' more for free delivery';
  } else {
    el.innerHTML = '<i class="fas fa-truck"></i> You\'ve qualified for free delivery!';
  }
}
