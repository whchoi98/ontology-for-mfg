'use client';

// Sidebar footer auth widget — fetches /api/auth/whoami to determine login state.
// Reads mfg_id_token cookie presence via whoami endpoint response.

import { useEffect, useState } from 'react';
import { LogIn, LogOut, User as UserIcon } from 'lucide-react';
import { apiUrl } from '@/lib/api-base';

type Whoami =
  | { authenticated: true; email?: string; sub?: string; username?: string }
  | { authenticated: false };

export function SidebarAuth() {
  const [me, setMe] = useState<Whoami | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(apiUrl('/auth/whoami'), { credentials: 'include' })
      .then(async (r) => {
        const body = await r.json().catch(() => ({ authenticated: false }));
        if (!cancelled) setMe(body as Whoami);
      })
      .catch(() => { if (!cancelled) setMe({ authenticated: false }); });
    return () => { cancelled = true; };
  }, []);

  if (!me) {
    return (
      <div className="border-t border-ink-700 px-5 py-3 text-xs text-ink-500">
        세션 확인 중…
      </div>
    );
  }

  if (!me.authenticated) {
    return (
      <div className="border-t border-ink-700 p-3">
        <a href={apiUrl('/auth/login')} className="btn btn-primary btn-sm w-full">
          <LogIn strokeWidth={1.5} />
          로그인
        </a>
      </div>
    );
  }

  const label = me.email || me.username || me.sub || 'authenticated';
  return (
    <div className="border-t border-ink-700 p-3 space-y-2">
      <div className="flex items-center gap-2 px-2 min-w-0">
        <UserIcon className="w-4 h-4 shrink-0 text-ink-500" strokeWidth={1.5} />
        <div className="min-w-0 flex-1">
          <div className="text-2xs text-ink-500 leading-4">로그인됨</div>
          <div className="text-xs text-ink-100 truncate" title={label}>{label}</div>
        </div>
      </div>
      <a href={apiUrl('/auth/logout')} className="btn btn-secondary btn-sm w-full">
        <LogOut strokeWidth={1.5} />
        로그아웃
      </a>
    </div>
  );
}
