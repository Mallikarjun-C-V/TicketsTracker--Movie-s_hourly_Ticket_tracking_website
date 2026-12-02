import { useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Clock3,
  Film,
  LayoutDashboard,
  Settings2
} from 'lucide-react';

const links = [
  { label: 'Overview', icon: LayoutDashboard, target: 'overview' },
  { label: 'Trackers', icon: Film, target: 'trackers' },
  { label: 'Observations', icon: Activity, target: 'timeline' },
  { label: 'Hourly analysis', icon: BarChart3, target: 'hourly-analysis' },
  { label: 'Session history', icon: Clock3, target: 'history' }
];

export default function Sidebar({ provider = '', connected = false }) {
  const [activeTarget, setActiveTarget] = useState('overview');

  // Automatically detect the currently visible section
  useEffect(() => {
    const sections = links
      .map(({ target }) => document.getElementById(target))
      .filter(Boolean);

    if (!sections.length) return;

    const visibilityMap = new Map();

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          visibilityMap.set(entry.target.id, {
            isIntersecting: entry.isIntersecting,
            ratio: entry.intersectionRatio,
            top: entry.boundingClientRect.top
          });
        });

        // Find the most relevant visible section.
        const visibleSections = sections
          .map((section) => ({
            id: section.id,
            ...visibilityMap.get(section.id)
          }))
          .filter((section) => section.isIntersecting);

        if (visibleSections.length > 0) {
          // Prefer the section closest to the top of the viewport.
          const currentSection = visibleSections.reduce((closest, section) => {
            const currentDistance = Math.abs(section.top);
            const closestDistance = Math.abs(closest.top);

            return currentDistance < closestDistance
              ? section
              : closest;
          });

          setActiveTarget(currentSection.id);
        }
      },
      {
        root: null,
        rootMargin: '-15% 0px -65% 0px',
        threshold: [0, 0.1, 0.25, 0.5, 0.75, 1]
      }
    );

    sections.forEach((section) => observer.observe(section));

    return () => {
      observer.disconnect();
    };
  }, []);

  // Smooth navigation when clicking sidebar links
  const scrollTo = (target) => {
    const section = document.getElementById(target);

    if (!section) {
      console.warn(
        `Sidebar navigation: Section with ID "${target}" was not found.`
      );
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

      {/* Brand */}
      <div className="brand-lockup">
        <div className="brand-mark">
          <span>t</span>
          <i />
        </div>

        <div className="brand-copy">
          <strong>
            Tickets<span>Tracker</span>
          </strong>
          <small>SALES MONITOR</small>
        </div>
      </div>

      {/* Navigation */}
      <div className="workspace-label">WORKSPACE</div>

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

      {/* Bottom Section */}
      <div className="sidebar-bottom">
        <div className="sidebar-rule" />

        {/* Backend Connection */}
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

        {/* Workspace Footer */}
        <div className="sidebar-foot">
          <Settings2 size={14} aria-hidden="true" />

          <span>Local workspace</span>

          <span className="version-tag">v1.0</span>
        </div>
      </div>

    </aside>
  );
}