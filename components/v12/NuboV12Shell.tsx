"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import "./nubo-v12.css";

const navItems = [
  { label: "旅客首頁", href: "/" },
  { label: "每日簡報", href: "/briefing" },
  { label: "角色分工", href: "/agents" },
  { label: "自動化", href: "/automations" },
  { label: "Google Home", href: "/smart-home" },
  { label: "活動紀錄", href: "/logs" },
  { label: "管理後台", href: "/admin" },
];

export default function NuboV12Shell({
  children,
  title = "NUBO V12",
  subtitle = "AI Automation Command Center",
}: {
  children: React.ReactNode;
  title?: string;
  subtitle?: string;
}) {
  const pathname = usePathname();

  return (
    <main className="nubo-v12-shell">
      <aside className="nubo-sidebar">
        <div className="nubo-brand">
          <div className="nubo-brand-mark">N</div>
          <div>
            <div className="nubo-brand-title">NUBO</div>
            <div className="nubo-brand-subtitle">Automation OS V12</div>
          </div>
        </div>

        <nav className="nubo-nav">
          {navItems.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={pathname === item.href ? "active" : ""}
            >
              <span>{item.label}</span>
            </Link>
          ))}
        </nav>

      </aside>

      <section className="nubo-main">
        <header className="nubo-topbar">
          <div>
            <div className="nubo-eyebrow">{subtitle}</div>
            <h1>{title}</h1>
          </div>
          <Link href="/admin" style={{ color: "#b8eaff" }}>回管理後台</Link>
        </header>

        {children}
      </section>
    </main>
  );
}
