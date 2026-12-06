import { useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Clock3,
  Film,
  GitCompareArrows,
  LayoutDashboard,
  Settings2
} from 'lucide-react';

const links = [
  { label: 'Overview', icon: LayoutDashboard, target: 'overview' },
  { label: 'Trackers', icon: Film, target: 'trackers' },
  { label: 'Observations', icon: Activity, target: 'timeline' },
  { label: 'Hourly analysis', icon: BarChart3, target: 'hourly-analysis' },
  { label: 'Compare movies', icon: GitCompareArrows, target: 'compare' },
  { label: 'Session history', icon: Clock3, target: 'history' }
];

export default function Sidebar({ provider = '', connected = false }) {
  const [activeTarget, setActiveTarget] = useState('overview');

  // Detect the active section using the actual scroll position.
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
          const rect = section.getBoundingClientRect();

          if (rect.top <= detectionPoint) {
            currentSection = section;
          } else {
            break;
          }
        }

        // Keep the final section active when reaching the bottom.
        const scrollElement =
          document.scrollingElement || document.documentElement;

        const isAtBottom =
          scrollElement.scrollTop + window.innerHeight >=
          scrollElement.scrollHeight - 5;

        if (isAtBottom) {
          currentSection = sections[sections.length - 1];
        }

        setActiveTarget((previous) =>
          previous === currentSection.id
            ? previous
            : currentSection.id
        );

        ticking = false;
      });
    };

    // Initial detection.
    updateActiveSection();

    // Normal browser scrolling.
    window.addEventListener('scroll', updateActiveSection, {
      passive: true
    });

    // Also detect scrolling inside nested containers.
    document.addEventListener('scroll', updateActiveSection, {
      passive: true,
      capture: true
    });

    // Recalculate when the viewport changes.
    window.addEventListener('resize', updateActiveSection);

    return () => {
      window.removeEventListener('scroll', updateActiveSection);

      document.removeEventListener(
        'scroll',
        updateActiveSection,
        true
      );

      window.removeEventListener('resize', updateActiveSection);
    };
  }, []);

  // Smooth navigation.
  const scrollTo = (target) => {
    const section = document.getElementById(target);

    if (!section) {
      console.warn(`Section not found: ${target}`);
      return;
    }

    setActiveTarget(target);

    section.scrollIntoView({
      behavior: 'smooth',
      block: 'start'
    });
  };

  return (
    <aside className="sidebar">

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
        {links.map(({ label, icon: Icon, target }) => {
          const isActive = activeTarget === target;

          return (
            <button
              key={target}
              type="button"
              className={`nav-link ${isActive ? 'active' : ''}`}
              onClick={() => scrollTo(target)}
              aria-current={isActive ? 'location' : undefined}
            >
              <Icon size={17} strokeWidth={1.9} />

              <span>{label}</span>

              {target === 'timeline' && (
                <span className="nav-dot" aria-hidden="true" />
              )}
            </button>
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