import { NavLink } from 'react-router-dom';
import { Bot, Home, MapPinned, Smartphone, UserCircle } from 'lucide-react';
import { triggerTouchRipple } from './touchRipple';
import './components.css';

const NAV_ITEMS = [
  { to: '/home', label: 'Home', icon: Home },
  { to: '/devices', label: 'My Devices', icon: Smartphone },
  { to: '/recover', label: 'Recover', icon: MapPinned },
  { to: '/assistant', label: 'AI Assistant', icon: Bot },
  { to: '/profile', label: 'Profile', icon: UserCircle },
];

export function BottomNavigation() {
  return (
    <nav className="umrn-bottom-nav" aria-label="Primary Bottom Navigation">
      <div className="umrn-bottom-nav__list">
        {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            onPointerDown={triggerTouchRipple}
            className={({ isActive }) =>
              `umrn-bottom-nav__item ${isActive ? 'umrn-bottom-nav__item--active' : ''}`
            }
          >
            <span className="umrn-bottom-nav__icon-wrap" aria-hidden="true">
              <Icon size={20} strokeWidth={2.2} />
            </span>
            <span className="umrn-bottom-nav__label">{label}</span>
          </NavLink>
        ))}
      </div>
    </nav>
  );
}
