import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  ChevronRight,
  Clock3,
  Film,
  GitCompareArrows,
  LayoutDashboard,
  Merge,
  Settings2
} from 'lucide-react';
import '../styles/sidebar-flyout.css';

/**
 * Finds one part inside a section, for example the chart inside "Hourly analysis".
 * Returns the element to scroll to, or null when that part is not on the page right now
 * (for example the comparison chart before two movies are chosen).
 */
const part = (sectionId, selector, closest) => () => {
  const node = document.getElementById(sectionId)?.querySelector(selector);
  if (!node) return null;
  return closest ? node.closest(closest) || node : node;
};

/**
 * Sidebar items. An item with `parts` shows a hover menu with those parts.
 * To add or rename a part, edit it here. `find` returns the element to scroll to.
 */
const links = [
  { label: 'Overview', icon: LayoutDashboard, target: 'overview' },
  { label: 'Trackers', icon: Film, target: 'trackers' },
  { label: 'Observations', icon: Activity, target: 'timeline' },
  {
    label: 'Hourly analysis',
    icon: BarChart3,
    target: 'hourly-analysis',
    parts: [
      { key: 'overview', label: 'Overview', hint: 'Summary numbers', find: () => document.getElementById('hourly-analysis') },
      { key: 'graph', label: 'Main graph', hint: 'Tickets per hour chart', find: part('hourly-analysis', '.analysis-subheading') },
      { key: 'breakdown', label: 'Hourly breakdown', hint: 'Table of every hour', find: part('hourly-analysis', '.analysis-table-heading') },
      { key: 'changes', label: 'Change between observations', hint: 'Reading-to-reading table', find: part('hourly-analysis', '.interval-heading') }
    ]
  },
  {
    label: 'Compare movies',
    icon: GitCompareArrows,
    target: 'compare',
    parts: [
      { key: 'choose', label: 'Choose movies', hint: 'Pick up to 5', find: part('compare', '.cmp-picker') },
      { key: 'tracked', label: 'When each movie was tracked', hint: 'Shared time map', find: part('compare', '.om', '.cmp-block') },
      { key: 'side', label: 'Side by side', hint: 'A card for each movie', find: part('compare', '.cmp-cards', '.cmp-block') },
      { key: 'graph', label: 'Combined graph', hint: 'Tickets per hour, together', find: part('compare', '.cc-shell') },
      { key: 'hourly', label: 'Hour by hour', hint: 'Table of every hour', find: part('compare', '.cmp-table-block') }
    ]
  },
  { label: 'Merge sessions', icon: Merge, target: 'merge' },
  { label: 'Session history', icon: Clock3, target: 'history' }
];

const isPhone = () => window.matchMedia('(max-width: 700px)').matches;

export default function Sidebar({ provider = '', connected = false }) {
  const [activeTarget, setActiveTarget] = useState('overview');
  const [activeChild, setActiveChild] = useState(null); // "section:part"
  const [flyout, setFlyout] = useState(null); // { target, top, left }
  const asideRef = useRef(null);
  const flyoutRef = useRef(null);
  const closeTimer = useRef(0);

  /* ------------------------------------------------ scroll position */
  // Detect the active section (and the active part inside it) from the real scroll position.
  useEffect(() => {
    let ticking = false;

    const updateActiveSection = () => {
      if (ticking) return;
      ticking = true;

      requestAnimationFrame(() => {
        const sections = links
          .map(({ target }) => document.getElementById(target))
          .filter(Boolean);

        if (sections.length === 0) {
          ticking = false;
          return;
        }

        // Detection line: 25% from the top of the viewport.
        const detectionPoint = window.innerHeight * 0.25;

        // Find the last section whose top has crossed the detection line.
        let currentSection = sections[0];
        for (const section of sections) {
          if (section.getBoundingClientRect().top <= detectionPoint) currentSection = section;
          else break;
        }

        // Keep the final section active when reaching the bottom.
        const scrollElement = document.scrollingElement || document.documentElement;
        const isAtBottom = scrollElement.scrollTop + window.innerHeight >= scrollElement.scrollHeight - 5;
        if (isAtBottom) currentSection = sections[sections.length - 1];

        setActiveTarget((previous) => (previous === currentSection.id ? previous : currentSection.id));

        // Which part of the section are we in?
        const item = links.find((link) => link.target === currentSection.id);
        let child = null;
        if (item?.parts) {
          for (const p of item.parts) {
            const element = p.find();
            if (element && element.getBoundingClientRect().top <= detectionPoint) child = `${item.target}:${p.key}`;
          }
        }
        setActiveChild((previous) => (previous === child ? previous : child));

        ticking = false;
      });
    };

    updateActiveSection();
    window.addEventListener('scroll', updateActiveSection, { passive: true });
    document.addEventListener('scroll', updateActiveSection, { passive: true, capture: true });
    window.addEventListener('resize', updateActiveSection);

    return () => {
      window.removeEventListener('scroll', updateActiveSection);
      document.removeEventListener('scroll', updateActiveSection, true);
      window.removeEventListener('resize', updateActiveSection);
    };
  }, []);

  /* ------------------------------------------------------ navigation */
  const closeNow = useCallback(() => {
    clearTimeout(closeTimer.current);
    setFlyout(null);
  }, []);

  // Smooth navigation to a whole section.
  const scrollTo = (target) => {
    const section = document.getElementById(target);
    if (!section) {
      console.warn(`Section not found: ${target}`);
      return;
    }
    setActiveTarget(target);
    closeNow();
    section.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // Smooth navigation to one part of a section, with a short highlight so the eye finds it.
  const scrollToPart = (link, item, element) => {
    closeNow();
    setActiveTarget(link.target);
    setActiveChild(`${link.target}:${item.key}`);
    element.scrollIntoView({ behavior: 'smooth', block: 'start' });
    element.classList.remove('nav-flash');
    void element.offsetWidth; // restart the animation if it is already running
    element.classList.add('nav-flash');
    window.setTimeout(() => element.classList.remove('nav-flash'), 1800);
  };

  /* --------------------------------------------------- hover menu */
  const openFlyout = (target, groupElement) => {
    if (isPhone()) return;
    clearTimeout(closeTimer.current);
    const itemBox = groupElement.getBoundingClientRect();
    const asideBox = asideRef.current.getBoundingClientRect();
    setFlyout((current) => (current && current.target === target ? current : { target, top: itemBox.top, left: asideBox.right }));
  };

  // A short delay lets the pointer travel from the item into the menu without it closing.
  const closeSoon = () => {
    clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => setFlyout(null), 160);
  };

  useEffect(() => () => clearTimeout(closeTimer.current), []);

  // Keep the menu inside the window (for example near the bottom of a short screen).
  useLayoutEffect(() => {
    if (!flyout || !flyoutRef.current) return;
    const height = flyoutRef.current.offsetHeight;
    const top = Math.max(12, Math.min(flyout.top, window.innerHeight - height - 12));
    flyoutRef.current.style.top = `${top}px`;
  }, [flyout]);

  // Tapping or clicking anywhere else closes the menu.
  useEffect(() => {
    if (!flyout) return undefined;
    const onPointerDown = (event) => {
      if (!event.target.closest?.('.nav-group')) closeNow();
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [flyout, closeNow]);

  const focusMenuItem = (group, which) => {
    const items = [...group.querySelectorAll('.nav-flyout-item')];
    if (!items.length) return;
    const index = items.indexOf(document.activeElement);
    const next = which === 'first' ? 0 : which === 'next' ? (index + 1) % items.length : (index - 1 + items.length) % items.length;
    items[next].focus();
  };

  const onGroupKeyDown = (event, link) => {
    const group = event.currentTarget;
    const onMainButton = event.target.classList?.contains('nav-link');
    if (event.key === 'Escape') {
      closeNow();
      group.querySelector('.nav-link')?.focus();
    } else if (onMainButton && (event.key === 'ArrowRight' || event.key === 'ArrowDown')) {
      event.preventDefault();
      openFlyout(link.target, group);
      window.requestAnimationFrame(() => focusMenuItem(group, 'first'));
    } else if (!onMainButton && event.key === 'ArrowDown') {
      event.preventDefault();
      focusMenuItem(group, 'next');
    } else if (!onMainButton && event.key === 'ArrowUp') {
      event.preventDefault();
      focusMenuItem(group, 'prev');
    } else if (!onMainButton && event.key === 'ArrowLeft') {
      event.preventDefault();
      group.querySelector('.nav-link')?.focus();
    }
  };

  /* --------------------------------------------------------- render */
  const renderMainButton = (link) => {
    const { label, icon: Icon, target, parts } = link;
    const isActive = activeTarget === target;
    return (
      <button
        type="button"
        className={`nav-link ${isActive ? 'active' : ''}`}
        onClick={() => scrollTo(target)}
        aria-current={isActive ? 'location' : undefined}
        aria-haspopup={parts ? 'menu' : undefined}
        aria-expanded={parts ? flyout?.target === target : undefined}
      >
        <Icon size={17} strokeWidth={1.9} />
        <span>{label}</span>
        {target === 'timeline' && <span className="nav-dot" aria-hidden="true" />}
        {parts && <ChevronRight className="nav-caret" size={15} strokeWidth={2.2} aria-hidden="true" />}
      </button>
    );
  };

  return (
    <aside className="sidebar" ref={asideRef}>

      <div className="brand-lockup">
        <div className="brand-mark">
          <span>t</span>
          <i />
        </div>

        <div className="brand-copy">
          <strong>
            Tickets<span>Tracker</span>
          </strong>
          <small>Sales monitor</small>
        </div>
      </div>

      <div className="workspace-label">Workspace</div>

      <nav className="side-nav" aria-label="Main navigation">
        {links.map((link) => {
          if (!link.parts) return <span key={link.target} className="nav-group nav-group-plain">{renderMainButton(link)}</span>;

          const isOpen = flyout?.target === link.target;
          return (
            <div
              key={link.target}
              className={`nav-group${isOpen ? ' is-open' : ''}`}
              onMouseEnter={(event) => openFlyout(link.target, event.currentTarget)}
              onMouseLeave={closeSoon}
              onFocus={(event) => {
                // Open for keyboard focus only, so a mouse click does not leave the menu stuck open.
                if (event.target.matches?.(':focus-visible')) openFlyout(link.target, event.currentTarget);
              }}
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) closeSoon();
              }}
              onKeyDown={(event) => onGroupKeyDown(event, link)}
            >
              {renderMainButton(link)}

              {isOpen && (
                <div
                  className="nav-flyout"
                  role="menu"
                  aria-label={`${link.label} sections`}
                  ref={flyoutRef}
                  style={{ top: flyout.top, left: flyout.left }}
                >
                  <div className="nav-flyout-title">{link.label}</div>

                  {link.parts.map((item, index) => {
                    const element = item.find();
                    const available = Boolean(element);
                    const isActive = activeChild === `${link.target}:${item.key}`;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        role="menuitem"
                        className={`nav-flyout-item${isActive ? ' is-active' : ''}${available ? '' : ' is-disabled'}`}
                        aria-disabled={!available}
                        title={available ? undefined : 'Choose two or more movies to see this part'}
                        onClick={() => {
                          if (available) {
                            scrollToPart(link, item, element);
                            return;
                          }
                          // Not on the page yet: take the person to the first part that is.
                          const fallback = link.parts.map((p) => ({ p, el: p.find() })).find((entry) => entry.el);
                          if (fallback) scrollToPart(link, fallback.p, fallback.el);
                          else scrollTo(link.target);
                        }}
                      >
                        <span className="nav-flyout-index">{index + 1}</span>
                        <span className="nav-flyout-text">
                          <b>{item.label}</b>
                          <small>{available ? item.hint : 'Choose 2 or more movies first'}</small>
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      <div className="sidebar-bottom">
        <div className="sidebar-rule" />

        <div className="connection-card">
          <div className="connection-topline" aria-live="polite">
            <span
              className={`connection-dot ${connected ? 'online' : ''}`}
              aria-hidden="true"
            />

            <span>
              {connected ? 'Backend connected' : 'Backend offline'}
            </span>
          </div>

          <div className="connection-sub">
            Provider:{' '}
            <b>
              {provider || (connected ? 'Unknown' : 'Unavailable')}
            </b>
          </div>
        </div>

        <div className="sidebar-foot">
          <Settings2 size={14} aria-hidden="true" />
          <span>Local workspace</span>
        </div>
      </div>

    </aside>
  );
}