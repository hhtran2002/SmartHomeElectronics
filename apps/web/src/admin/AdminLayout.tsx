import type { ReactNode } from 'react'
import type { AuthUser } from '../types'
import './AdminTheme.css'
import { featureFlags } from '../featureFlags'

type AdminMenuKey = 'dashboard' | 'orders' | 'products' | 'categories' | 'promotions' | 'reviews' | 'returns' | 'inventory' | 'shipper' | 'cod' | 'users' | 'reports' | 'serials' | 'settings'

type Props = {
  active: AdminMenuKey
  children: ReactNode
  user: AuthUser | null
}

const menuItems: Array<{ key: AdminMenuKey; label: string; href: string }> = [
  { key: 'dashboard', label: 'Dashboard', href: '#/admin/dashboard' },
  { key: 'orders', label: 'Đơn hàng', href: '#/admin/orders' },
  { key: 'products', label: 'Sản phẩm', href: '#/admin/products' },
  { key: 'categories', label: 'Danh mục', href: '#/admin/categories' },
  { key: 'promotions', label: 'Khuyến mãi', href: '#/admin/promotions' },
  { key: 'reviews', label: 'Đánh giá', href: '#/admin/reviews' },
  { key: 'returns', label: 'Hoàn hàng', href: '#/admin/returns' },
  { key: 'inventory', label: 'Kho hàng', href: '#/warehouse' },
  { key: 'shipper', label: 'Giao hàng', href: '#/shipper' },
  { key: 'cod', label: 'Đối soát COD', href: '#/admin/cod-remittances' },
  { key: 'users', label: 'Nhân viên', href: '#/admin/users' },
  { key: 'reports', label: 'Báo cáo', href: '#/admin/reports' },
  { key: 'serials', label: '📟 Mã Serial / S/N', href: '#/admin/serials' },
  { key: 'settings', label: '⚙️ Tham số hệ thống', href: '#/admin/settings' },
]

const menu = menuItems.filter((item) => featureFlags.extendedDeliveryWorkflow || !['shipper', 'cod'].includes(item.key))

export function AdminLayout({ active, children, user }: Props) {
  return (
    <main className="admin-shell">
      <aside className="admin-sidebar">
        <div className="admin-sidebar-head">
          <span className="admin-workspace-label">AA Smart · Operations</span>
          <div className="admin-account">
            <span>{(user?.fullName ?? 'A').trim().charAt(0).toUpperCase()}</span>
            <div>
              <strong>{user?.fullName ?? 'Chưa đăng nhập'}</strong>
              <small>Quản trị hệ thống</small>
            </div>
          </div>
        </div>
        <p className="admin-nav-label">Điều hành</p>
        <nav className="admin-nav">
          {menu.map((item) => (
            <a className={active === item.key ? 'active' : ''} href={item.href} key={item.key}>
              {item.label}
            </a>
          ))}
        </nav>
      </aside>
      <section className="admin-content">
        <div className="admin-content-inner">{children}</div>
      </section>
    </main>
  )
}
