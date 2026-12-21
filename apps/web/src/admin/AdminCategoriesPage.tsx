import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import {
  createAdminCategoryAttribute,
  createCategory,
  createMasterBrand,
  createMasterSupplier,
  createMasterWarehouse,
  deleteAdminCategoryAttribute,
  getAdminCategories,
  getAdminCategoryAttributes,
  getMasterBrands,
  getMasterPaymentMethods,
  getMasterSuppliers,
  getMasterWarehouses,
  updateAdminCategory,
  updateAdminCategoryAttribute,
  updateMasterBrand,
  updateMasterPaymentMethod,
  updateMasterSupplier,
  updateMasterWarehouse,
  type MasterBrand,
  type MasterPaymentMethod,
  type MasterSupplier,
  type MasterWarehouse,
} from '../api'
import type { AdminCategory, AdminCategoryAttribute } from '../types'

type Props = {
  roles: string[]
  token: string
}

type MasterTab = 'categories' | 'brands' | 'warehouses' | 'suppliers' | 'payment-methods'

export function AdminCategoriesPage({ roles, token }: Props) {
  const [activeTab, setActiveTab] = useState<MasterTab>('categories')
  const [categories, setCategories] = useState<AdminCategory[]>([])
  const [selectedId, setSelectedId] = useState<number>(0)
  const [attributes, setAttributes] = useState<AdminCategoryAttribute[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  // Tab 1: Danh mục sản phẩm & Thuộc tính
  const [newName, setNewName] = useState('')
  const [editName, setEditName] = useState('')
  const [editSlug, setEditSlug] = useState('')
  const [editStatus, setEditStatus] = useState<'Active' | 'Inactive'>('Active')
  const [editingAttrId, setEditingAttrId] = useState<number | null>(null)
  const [attrName, setAttrName] = useState('')
  const [attrType, setAttrType] = useState<'Text' | 'Number' | 'Boolean'>('Text')
  const [attrUnit, setAttrUnit] = useState('')
  const [attrFilterable, setAttrFilterable] = useState(true)
  const [attrSearchable, setAttrSearchable] = useState(true)

  // Tab 2: Thương hiệu
  const [brands, setBrands] = useState<MasterBrand[]>([])
  const [editingBrandId, setEditingBrandId] = useState<number | null>(null)
  const [brandForm, setBrandForm] = useState({ brandName: '', country: '', description: '', status: 'Active' as 'Active' | 'Inactive' })

  // Tab 3: Kho hàng
  const [warehouses, setWarehouses] = useState<MasterWarehouse[]>([])
  const [editingWhId, setEditingWhId] = useState<number | null>(null)
  const [whForm, setWhForm] = useState({ warehouseName: '', address: '', status: 'Active' as 'Active' | 'Inactive' })

  // Tab 4: Nhà cung cấp
  const [suppliers, setSuppliers] = useState<MasterSupplier[]>([])
  const [editingSupId, setEditingSupId] = useState<number | null>(null)
  const [supForm, setSupForm] = useState({ supplierName: '', phone: '', email: '', address: '', status: 'Active' as 'Active' | 'Inactive' })

  // Tab 5: Phương thức thanh toán
  const [paymentMethods, setPaymentMethods] = useState<MasterPaymentMethod[]>([])
  const [editingPmId, setEditingPmId] = useState<number | null>(null)
  const [pmForm, setPmForm] = useState({ methodName: '', status: 'Active' as 'Active' | 'Inactive' })

  const canManage = roles.includes('SystemAdmin')
  const selectedCategory = categories.find((c) => c.id === selectedId) ?? null

  async function loadCategories(preferId?: number) {
    setLoading(true)
    setError('')
    try {
      const res = await getAdminCategories(token)
      setCategories(res.data)
      const nextId = preferId ?? (res.data.some((c) => c.id === selectedId) ? selectedId : (res.data[0]?.id ?? 0))
      setSelectedId(nextId)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được danh sách danh mục.')
    } finally {
      setLoading(false)
    }
  }

  async function loadMasterTabData(tab: MasterTab) {
    setError('')
    try {
      if (tab === 'brands') {
        const res = await getMasterBrands(token)
        setBrands(res.data)
      } else if (tab === 'warehouses') {
        const res = await getMasterWarehouses(token)
        setWarehouses(res.data)
      } else if (tab === 'suppliers') {
        const res = await getMasterSuppliers(token)
        setSuppliers(res.data)
      } else if (tab === 'payment-methods') {
        const res = await getMasterPaymentMethods(token)
        setPaymentMethods(res.data)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được dữ liệu danh mục nền.')
    }
  }

  async function loadAttributes(categoryId: number) {
    if (!categoryId) {
      setAttributes([])
      return
    }
    try {
      const res = await getAdminCategoryAttributes(categoryId, token)
      setAttributes(res.data)
    } catch {
      setAttributes([])
    }
  }

  useEffect(() => {
    if (!token || !canManage) return
    void loadCategories()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, canManage])

  useEffect(() => {
    if (!token || !canManage || activeTab === 'categories') return
    void loadMasterTabData(activeTab)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, token, canManage])

  useEffect(() => {
    if (!selectedCategory) {
      setEditName('')
      setEditSlug('')
      setEditStatus('Active')
      setAttributes([])
      return
    }
    setEditName(selectedCategory.name)
    setEditSlug(selectedCategory.slug)
    setEditStatus(selectedCategory.status)
    setEditingAttrId(null)
    setAttrName('')
    setAttrUnit('')
    setAttrType('Text')
    setAttrFilterable(true)
    setAttrSearchable(true)
    void loadAttributes(selectedCategory.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, categories])

  async function handleCreateCategory(e: FormEvent) {
    e.preventDefault()
    if (!newName.trim()) return
    setSaving(true)
    setError('')
    setSuccess('')
    try {
      const res = await createCategory(newName.trim(), token)
      setNewName('')
      setSuccess(`Đã tạo danh mục "${res.data.name}".`)
      await loadCategories(res.data.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tạo được danh mục.')
    } finally {
      setSaving(false)
    }
  }

  async function handleUpdateCategory(e: FormEvent) {
    e.preventDefault()
    if (!selectedCategory || !editName.trim()) return
    setSaving(true)
    setError('')
    setSuccess('')
    try {
      await updateAdminCategory(selectedCategory.id, {
        name: editName.trim(),
        slug: editSlug.trim() || editName.trim(),
        status: editStatus,
      }, token)
      setSuccess(`Đã cập nhật danh mục "${editName.trim()}".`)
      await loadCategories(selectedCategory.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không cập nhật được danh mục.')
    } finally {
      setSaving(false)
    }
  }

  async function handleSaveAttribute(e: FormEvent) {
    e.preventDefault()
    if (!selectedCategory || !attrName.trim()) return
    setSaving(true)
    setError('')
    setSuccess('')
    try {
      const payload = {
        attributeName: attrName.trim(),
        dataType: attrType,
        unit: attrUnit.trim() || null,
        isFilterable: attrFilterable,
        isSearchable: attrSearchable,
      }
      if (editingAttrId) {
        await updateAdminCategoryAttribute(selectedCategory.id, editingAttrId, payload, token)
        setSuccess(`Đã cập nhật thuộc tính "${attrName.trim()}".`)
      } else {
        await createAdminCategoryAttribute(selectedCategory.id, payload, token)
        setSuccess(`Đã thêm thuộc tính "${attrName.trim()}".`)
      }
      setEditingAttrId(null)
      setAttrName('')
      setAttrUnit('')
      setAttrType('Text')
      setAttrFilterable(true)
      setAttrSearchable(true)
      await loadAttributes(selectedCategory.id)
      await loadCategories(selectedCategory.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không lưu được thuộc tính.')
    } finally {
      setSaving(false)
    }
  }

  async function handleDeleteAttribute(attr: AdminCategoryAttribute) {
    if (!selectedCategory) return
    const ok = window.confirm(
      attr.usageCount > 0
        ? `Thuộc tính "${attr.attributeName}" đang gắn với ${attr.usageCount} sản phẩm. Bạn có chắc muốn xóa?`
        : `Xóa thuộc tính "${attr.attributeName}" khỏi danh mục này?`,
    )
    if (!ok) return
    setSaving(true)
    setError('')
    setSuccess('')
    try {
      await deleteAdminCategoryAttribute(selectedCategory.id, attr.attributeId, token)
      setSuccess(`Đã xóa thuộc tính "${attr.attributeName}".`)
      await loadAttributes(selectedCategory.id)
      await loadCategories(selectedCategory.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không xóa được thuộc tính.')
    } finally {
      setSaving(false)
    }
  }

  async function handleSaveBrand(e: FormEvent) {
    e.preventDefault()
    if (!brandForm.brandName.trim()) return
    setSaving(true)
    setError('')
    setSuccess('')
    try {
      if (editingBrandId) {
        await updateMasterBrand(editingBrandId, {
          brandName: brandForm.brandName.trim(),
          country: brandForm.country.trim() || undefined,
          description: brandForm.description.trim() || undefined,
          status: brandForm.status,
        }, token)
        setSuccess(`Đã cập nhật thương hiệu "${brandForm.brandName.trim()}".`)
      } else {
        await createMasterBrand({
          brandName: brandForm.brandName.trim(),
          country: brandForm.country.trim() || undefined,
          description: brandForm.description.trim() || undefined,
        }, token)
        setSuccess(`Đã thêm thương hiệu "${brandForm.brandName.trim()}".`)
      }
      setEditingBrandId(null)
      setBrandForm({ brandName: '', country: '', description: '', status: 'Active' })
      await loadMasterTabData('brands')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không lưu được thương hiệu.')
    } finally {
      setSaving(false)
    }
  }

  async function handleSaveWarehouse(e: FormEvent) {
    e.preventDefault()
    if (!whForm.warehouseName.trim()) return
    setSaving(true)
    setError('')
    setSuccess('')
    try {
      if (editingWhId) {
        await updateMasterWarehouse(editingWhId, {
          warehouseName: whForm.warehouseName.trim(),
          address: whForm.address.trim() || undefined,
          status: whForm.status,
        }, token)
        setSuccess(`Đã cập nhật kho "${whForm.warehouseName.trim()}".`)
      } else {
        await createMasterWarehouse({
          warehouseName: whForm.warehouseName.trim(),
          address: whForm.address.trim() || undefined,
        }, token)
        setSuccess(`Đã thêm kho hàng "${whForm.warehouseName.trim()}".`)
      }
      setEditingWhId(null)
      setWhForm({ warehouseName: '', address: '', status: 'Active' })
      await loadMasterTabData('warehouses')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không lưu được kho hàng.')
    } finally {
      setSaving(false)
    }
  }

  async function handleSaveSupplier(e: FormEvent) {
    e.preventDefault()
    if (!supForm.supplierName.trim()) return
    setSaving(true)
    setError('')
    setSuccess('')
    try {
      if (editingSupId) {
        await updateMasterSupplier(editingSupId, {
          supplierName: supForm.supplierName.trim(),
          phone: supForm.phone.trim() || undefined,
          email: supForm.email.trim() || undefined,
          address: supForm.address.trim() || undefined,
          status: supForm.status,
        }, token)
        setSuccess(`Đã cập nhật nhà cung cấp "${supForm.supplierName.trim()}".`)
      } else {
        await createMasterSupplier({
          supplierName: supForm.supplierName.trim(),
          phone: supForm.phone.trim() || undefined,
          email: supForm.email.trim() || undefined,
          address: supForm.address.trim() || undefined,
        }, token)
        setSuccess(`Đã thêm nhà cung cấp "${supForm.supplierName.trim()}".`)
      }
      setEditingSupId(null)
      setSupForm({ supplierName: '', phone: '', email: '', address: '', status: 'Active' })
      await loadMasterTabData('suppliers')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không lưu được nhà cung cấp.')
    } finally {
      setSaving(false)
    }
  }

  async function handleSavePaymentMethod(e: FormEvent) {
    e.preventDefault()
    if (!editingPmId || !pmForm.methodName.trim()) return
    setSaving(true)
    setError('')
    setSuccess('')
    try {
      await updateMasterPaymentMethod(editingPmId, {
        methodName: pmForm.methodName.trim(),
        status: pmForm.status,
      }, token)
      setSuccess(`Đã cập nhật phương thức thanh toán "${pmForm.methodName.trim()}".`)
      setEditingPmId(null)
      setPmForm({ methodName: '', status: 'Active' })
      await loadMasterTabData('payment-methods')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không lưu được phương thức thanh toán.')
    } finally {
      setSaving(false)
    }
  }

  if (!token) return <div className="status-card error">Bạn cần đăng nhập để quản lý danh mục.</div>
  if (!canManage) return <div className="status-card error">Chỉ SystemAdmin mới có quyền quản lý danh mục hệ thống.</div>

  const tabItems: Array<{ key: MasterTab; label: string }> = [
    { key: 'categories', label: 'Danh mục sản phẩm & Thuộc tính' },
    { key: 'brands', label: 'Thương hiệu' },
    { key: 'warehouses', label: 'Kho hàng' },
    { key: 'suppliers', label: 'Nhà cung cấp' },
    { key: 'payment-methods', label: 'Phương thức thanh toán' },
  ]

  return (
    <>
      <section className="section-heading">
        <div>
          <span className="eyebrow">Quản trị Dữ liệu nền (Master Data Management)</span>
          <h2>Quản lý Danh mục hệ thống</h2>
          <p>Tập trung toàn bộ các danh mục dữ liệu mang tính ổn định: danh mục sản phẩm &amp; thuộc tính kỹ thuật, thương hiệu, kho hàng, nhà cung cấp và phương thức thanh toán.</p>
        </div>
      </section>

      <nav className="report-mode-tabs" aria-label="Nhóm dữ liệu danh mục" style={{ marginBottom: '16px' }}>
        {tabItems.map((t) => (
          <button
            key={t.key}
            type="button"
            className={activeTab === t.key ? 'active' : ''}
            onClick={() => {
              setActiveTab(t.key)
              setError('')
              setSuccess('')
            }}
          >
            {t.label}
          </button>
        ))}
      </nav>

      {error && <div className="status-card error">{error}</div>}
      {success && <div className="status-card success">{success}</div>}

      {/* TAB 1: DANH MỤC SẢN PHẨM & THUỘC TÍNH */}
      {activeTab === 'categories' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(280px, 1fr) minmax(0, 1.8fr)', gap: '20px', alignItems: 'start', marginTop: '12px' }}>
          <section className="admin-panel-card" style={{ margin: 0 }}>
            <h3 style={{ margin: '0 0 12px', fontSize: '16px' }}>Danh mục ({categories.length})</h3>
            <form onSubmit={handleCreateCategory} style={{ display: 'flex', gap: '8px', marginBottom: '16px' }}>
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Tên danh mục mới..."
                style={{ flex: 1, padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }}
              />
              <button
                type="submit"
                disabled={saving || !newName.trim()}
                style={{ padding: '8px 14px', borderRadius: '8px', border: 0, background: '#0284c7', color: '#fff', fontWeight: 700, cursor: 'pointer', fontSize: '13px' }}
              >
                + Thêm
              </button>
            </form>

            {loading ? (
              <p style={{ color: '#64748b', fontSize: '13px' }}>Đang tải danh mục...</p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {categories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedId(cat.id)}
                    style={{
                      textAlign: 'left',
                      padding: '12px 14px',
                      borderRadius: '10px',
                      border: selectedId === cat.id ? '2px solid #0284c7' : '1px solid #e2e8f0',
                      background: selectedId === cat.id ? '#f0f9ff' : '#fff',
                      cursor: 'pointer',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <div>
                      <strong style={{ display: 'block', color: '#0f172a', fontSize: '14px' }}>{cat.name}</strong>
                      <small style={{ color: '#64748b', fontSize: '12px' }}>
                        /{cat.slug} · {cat.productCount} sản phẩm · {cat.attributeCount} thuộc tính
                      </small>
                    </div>
                    <span style={{
                      fontSize: '11px',
                      fontWeight: 700,
                      padding: '2px 8px',
                      borderRadius: '999px',
                      background: cat.status === 'Active' ? '#dcfce7' : '#fee2e2',
                      color: cat.status === 'Active' ? '#15803d' : '#b91c1c',
                    }}>
                      {cat.status === 'Active' ? 'Đang bật' : 'Đã ẩn'}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>

          {selectedCategory && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
              <section className="admin-panel-card" style={{ margin: 0 }}>
                <span className="eyebrow">Thông tin danh mục #{selectedCategory.id}</span>
                <h3 style={{ margin: '4px 0 14px', fontSize: '17px' }}>Cập nhật danh mục</h3>
                <form onSubmit={handleUpdateCategory} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px', alignItems: 'end' }}>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12px', fontWeight: 700, color: '#334155' }}>
                    Tên danh mục
                    <input value={editName} onChange={(e) => setEditName(e.target.value)} required style={{ padding: '9px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }} />
                  </label>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12px', fontWeight: 700, color: '#334155' }}>
                    Slug URL
                    <input value={editSlug} onChange={(e) => setEditSlug(e.target.value)} required style={{ padding: '9px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }} />
                  </label>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12px', fontWeight: 700, color: '#334155' }}>
                    Trạng thái
                    <select value={editStatus} onChange={(e) => setEditStatus(e.target.value as 'Active' | 'Inactive')} style={{ padding: '9px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }}>
                      <option value="Active">Đang hiển thị (Active)</option>
                      <option value="Inactive">Tạm ẩn (Inactive)</option>
                    </select>
                  </label>
                  <button type="submit" disabled={saving} style={{ padding: '10px 16px', borderRadius: '8px', border: 0, background: '#0f172a', color: '#fff', fontWeight: 700, cursor: 'pointer', fontSize: '13px' }}>
                    {saving ? 'Đang lưu...' : 'Lưu thay đổi'}
                  </button>
                </form>
              </section>

              <section className="admin-panel-card" style={{ margin: 0 }}>
                <span className="eyebrow">Bộ thuộc tính đặc trưng (CategoryAttribute)</span>
                <h3 style={{ margin: '4px 0 12px', fontSize: '17px' }}>
                  Thuộc tính kỹ thuật của “{selectedCategory.name}” ({attributes.length})
                </h3>

                <form onSubmit={handleSaveAttribute} style={{ background: '#f8fafc', padding: '14px', borderRadius: '10px', border: '1px solid #e2e8f0', marginBottom: '16px' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '10px' }}>
                    <input value={attrName} onChange={(e) => setAttrName(e.target.value)} placeholder="Tên thuộc tính (Ví dụ: Năm ra mắt, Công suất)" required style={{ padding: '8px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '13px' }} />
                    <select value={attrType} onChange={(e) => setAttrType(e.target.value as 'Text' | 'Number' | 'Boolean')} style={{ padding: '8px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '13px' }}>
                      <option value="Text">Văn bản (Text)</option>
                      <option value="Number">Số (Number)</option>
                      <option value="Boolean">Có / Không (Boolean)</option>
                    </select>
                    <input value={attrUnit} onChange={(e) => setAttrUnit(e.target.value)} placeholder="Đơn vị (W, lít, kg, inch...)" style={{ padding: '8px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '13px' }} />
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '10px', flexWrap: 'wrap', gap: '10px' }}>
                    <div style={{ display: 'flex', gap: '16px', fontSize: '13px', color: '#334155' }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <input type="checkbox" checked={attrFilterable} onChange={(e) => setAttrFilterable(e.target.checked)} />
                        Cho phép lọc trên Storefront
                      </label>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <input type="checkbox" checked={attrSearchable} onChange={(e) => setAttrSearchable(e.target.checked)} />
                        Dùng cho AI &amp; Tìm kiếm
                      </label>
                    </div>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      {editingAttrId && (
                        <button type="button" onClick={() => { setEditingAttrId(null); setAttrName(''); setAttrUnit(''); setAttrType('Text') }} style={{ padding: '7px 12px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#fff', fontSize: '12px', cursor: 'pointer' }}>
                          Hủy sửa
                        </button>
                      )}
                      <button type="submit" disabled={saving || !attrName.trim()} style={{ padding: '7px 14px', borderRadius: '6px', border: 0, background: '#0284c7', color: '#fff', fontWeight: 700, fontSize: '12px', cursor: 'pointer' }}>
                        {editingAttrId ? 'Cập nhật thuộc tính' : '+ Thêm thuộc tính'}
                      </button>
                    </div>
                  </div>
                </form>

                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                    <thead>
                      <tr style={{ background: '#f8fafc', borderBottom: '2px solid #e2e8f0', textAlign: 'left', color: '#475569' }}>
                        <th style={{ padding: '8px 10px' }}>Tên thuộc tính</th>
                        <th style={{ padding: '8px 10px' }}>Kiểu</th>
                        <th style={{ padding: '8px 10px' }}>Đơn vị</th>
                        <th style={{ padding: '8px 10px', textAlign: 'center' }}>Lọc</th>
                        <th style={{ padding: '8px 10px', textAlign: 'center' }}>AI/Search</th>
                        <th style={{ padding: '8px 10px', textAlign: 'right' }}>Đã gắn</th>
                        <th style={{ padding: '8px 10px', textAlign: 'right' }}>Thao tác</th>
                      </tr>
                    </thead>
                    <tbody>
                      {attributes.length === 0 ? (
                        <tr><td colSpan={7} style={{ textAlign: 'center', padding: '18px', color: '#64748b' }}>Danh mục này chưa có thuộc tính kỹ thuật nào.</td></tr>
                      ) : attributes.map((attr) => (
                        <tr key={attr.attributeId} style={{ borderBottom: '1px solid #f1f5f9' }}>
                          <td style={{ padding: '8px 10px', fontWeight: 600, color: '#0f172a' }}>{attr.attributeName}</td>
                          <td style={{ padding: '8px 10px', color: '#475569' }}>{attr.dataType}</td>
                          <td style={{ padding: '8px 10px', color: '#64748b' }}>{attr.unit || '—'}</td>
                          <td style={{ padding: '8px 10px', textAlign: 'center' }}>{attr.isFilterable ? '✅' : '—'}</td>
                          <td style={{ padding: '8px 10px', textAlign: 'center' }}>{attr.isSearchable ? '✅' : '—'}</td>
                          <td style={{ padding: '8px 10px', textAlign: 'right', color: '#64748b', whiteSpace: 'nowrap' }}>{attr.usageCount} sản phẩm</td>
                          <td style={{ padding: '8px 10px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingAttrId(attr.attributeId)
                                setAttrName(attr.attributeName)
                                setAttrType(attr.dataType)
                                setAttrUnit(attr.unit ?? '')
                                setAttrFilterable(attr.isFilterable)
                                setAttrSearchable(attr.isSearchable)
                              }}
                              style={{ marginRight: '6px', padding: '4px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#fff', fontSize: '12px', cursor: 'pointer' }}
                            >
                              Sửa
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteAttribute(attr)}
                              style={{ padding: '4px 8px', borderRadius: '6px', border: '1px solid #fecaca', background: '#fef2f2', color: '#b91c1c', fontSize: '12px', cursor: 'pointer' }}
                            >
                              Xóa
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: THƯƠNG HIỆU */}
      {activeTab === 'brands' && (
        <section className="admin-panel-card" style={{ marginTop: '12px' }}>
          <span className="eyebrow">Danh mục Thương hiệu (dbo.Brand)</span>
          <h3 style={{ margin: '4px 0 14px', fontSize: '17px' }}>Quản lý Hãng sản xuất ({brands.length})</h3>
          <form onSubmit={handleSaveBrand} style={{ background: '#f8fafc', padding: '14px', borderRadius: '10px', border: '1px solid #e2e8f0', marginBottom: '16px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px', alignItems: 'end' }}>
            <input value={brandForm.brandName} onChange={(e) => setBrandForm({ ...brandForm, brandName: e.target.value })} placeholder="Tên thương hiệu (Ví dụ: Samsung)" required style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }} />
            <input value={brandForm.country} onChange={(e) => setBrandForm({ ...brandForm, country: e.target.value })} placeholder="Xuất xứ (Ví dụ: Hàn Quốc, Nhật Bản)" style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }} />
            <input value={brandForm.description} onChange={(e) => setBrandForm({ ...brandForm, description: e.target.value })} placeholder="Mô tả ngắn" style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }} />
            {editingBrandId && (
              <select value={brandForm.status} onChange={(e) => setBrandForm({ ...brandForm, status: e.target.value as 'Active' | 'Inactive' })} style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }}>
                <option value="Active">Đang bật (Active)</option>
                <option value="Inactive">Tạm ẩn (Inactive)</option>
              </select>
            )}
            <div style={{ display: 'flex', gap: '8px' }}>
              {editingBrandId && (
                <button type="button" onClick={() => { setEditingBrandId(null); setBrandForm({ brandName: '', country: '', description: '', status: 'Active' }) }} style={{ padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#fff', fontSize: '12px', cursor: 'pointer' }}>
                  Hủy
                </button>
              )}
              <button type="submit" disabled={saving} style={{ padding: '8px 16px', borderRadius: '8px', border: 0, background: '#0284c7', color: '#fff', fontWeight: 700, fontSize: '13px', cursor: 'pointer' }}>
                {editingBrandId ? 'Lưu cập nhật' : '+ Thêm hãng'}
              </button>
            </div>
          </form>

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
              <thead>
                <tr style={{ background: '#f8fafc', borderBottom: '2px solid #e2e8f0', textAlign: 'left', color: '#475569' }}>
                  <th style={{ padding: '9px 10px' }}>Thương hiệu</th>
                  <th style={{ padding: '9px 10px' }}>Quốc gia</th>
                  <th style={{ padding: '9px 10px' }}>Mô tả</th>
                  <th style={{ padding: '9px 10px', textAlign: 'right', whiteSpace: 'nowrap' }}>Số sản phẩm</th>
                  <th style={{ padding: '9px 10px', textAlign: 'center' }}>Trạng thái</th>
                  <th style={{ padding: '9px 10px', textAlign: 'right' }}>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {brands.map((b) => (
                  <tr key={b.brandId} style={{ borderBottom: '1px solid #f1f5f9' }}>
                    <td style={{ padding: '9px 10px', fontWeight: 700, color: '#0f172a' }}>{b.brandName}</td>
                    <td style={{ padding: '9px 10px', color: '#475569' }}>{b.country || '—'}</td>
                    <td style={{ padding: '9px 10px', color: '#64748b' }}>{b.description || '—'}</td>
                    <td style={{ padding: '9px 10px', textAlign: 'right', fontWeight: 600 }}>{b.productCount}</td>
                    <td style={{ padding: '9px 10px', textAlign: 'center' }}>
                      <span style={{ fontSize: '11px', fontWeight: 700, padding: '2px 8px', borderRadius: '999px', background: b.status === 'Active' ? '#dcfce7' : '#fee2e2', color: b.status === 'Active' ? '#15803d' : '#b91c1c' }}>
                        {b.status === 'Active' ? 'Đang bật' : 'Tạm ẩn'}
                      </span>
                    </td>
                    <td style={{ padding: '9px 10px', textAlign: 'right' }}>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingBrandId(b.brandId)
                          setBrandForm({ brandName: b.brandName, country: b.country ?? '', description: b.description ?? '', status: b.status })
                        }}
                        style={{ padding: '4px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#fff', fontSize: '12px', cursor: 'pointer' }}
                      >
                        Sửa
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 3: KHO HÀNG */}
      {activeTab === 'warehouses' && (
        <section className="admin-panel-card" style={{ marginTop: '12px' }}>
          <span className="eyebrow">Danh mục Kho hàng (dbo.Warehouse)</span>
          <h3 style={{ margin: '4px 0 14px', fontSize: '17px' }}>Quản lý Danh sách Kho lưu trữ ({warehouses.length})</h3>
          <form onSubmit={handleSaveWarehouse} style={{ background: '#f8fafc', padding: '14px', borderRadius: '10px', border: '1px solid #e2e8f0', marginBottom: '16px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px', alignItems: 'end' }}>
            <input value={whForm.warehouseName} onChange={(e) => setWhForm({ ...whForm, warehouseName: e.target.value })} placeholder="Tên kho (Ví dụ: Kho Tổng TP. Hồ Chí Minh)" required style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }} />
            <input value={whForm.address} onChange={(e) => setWhForm({ ...whForm, address: e.target.value })} placeholder="Địa chỉ kho" style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }} />
            {editingWhId && (
              <select value={whForm.status} onChange={(e) => setWhForm({ ...whForm, status: e.target.value as 'Active' | 'Inactive' })} style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }}>
                <option value="Active">Hoạt động (Active)</option>
                <option value="Inactive">Tạm ngưng (Inactive)</option>
              </select>
            )}
            <div style={{ display: 'flex', gap: '8px' }}>
              {editingWhId && (
                <button type="button" onClick={() => { setEditingWhId(null); setWhForm({ warehouseName: '', address: '', status: 'Active' }) }} style={{ padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#fff', fontSize: '12px', cursor: 'pointer' }}>
                  Hủy
                </button>
              )}
              <button type="submit" disabled={saving} style={{ padding: '8px 16px', borderRadius: '8px', border: 0, background: '#0284c7', color: '#fff', fontWeight: 700, fontSize: '13px', cursor: 'pointer' }}>
                {editingWhId ? 'Lưu kho' : '+ Thêm kho'}
              </button>
            </div>
          </form>

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
              <thead>
                <tr style={{ background: '#f8fafc', borderBottom: '2px solid #e2e8f0', textAlign: 'left', color: '#475569' }}>
                  <th style={{ padding: '9px 10px' }}>Tên kho</th>
                  <th style={{ padding: '9px 10px' }}>Địa chỉ</th>
                  <th style={{ padding: '9px 10px', textAlign: 'right', whiteSpace: 'nowrap' }}>Số mã SKU</th>
                  <th style={{ padding: '9px 10px', textAlign: 'right' }}>Tổng số lượng tồn kho thực tế</th>
                  <th style={{ padding: '9px 10px', textAlign: 'center' }}>Trạng thái</th>
                  <th style={{ padding: '9px 10px', textAlign: 'right' }}>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {warehouses.map((w) => (
                  <tr key={w.warehouseId} style={{ borderBottom: '1px solid #f1f5f9' }}>
                    <td style={{ padding: '9px 10px', fontWeight: 700, color: '#0f172a' }}>{w.warehouseName}</td>
                    <td style={{ padding: '9px 10px', color: '#475569' }}>{w.address || '—'}</td>
                    <td style={{ padding: '9px 10px', textAlign: 'right' }}>{w.skuCount}</td>
                    <td style={{ padding: '9px 10px', textAlign: 'right', fontWeight: 700 }}>{w.totalStock}</td>
                    <td style={{ padding: '9px 10px', textAlign: 'center' }}>
                      <span style={{ fontSize: '11px', fontWeight: 700, padding: '2px 8px', borderRadius: '999px', background: w.status === 'Active' ? '#dcfce7' : '#fee2e2', color: w.status === 'Active' ? '#15803d' : '#b91c1c' }}>
                        {w.status === 'Active' ? 'Hoạt động' : 'Tạm ngưng'}
                      </span>
                    </td>
                    <td style={{ padding: '9px 10px', textAlign: 'right' }}>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingWhId(w.warehouseId)
                          setWhForm({ warehouseName: w.warehouseName, address: w.address ?? '', status: w.status })
                        }}
                        style={{ padding: '4px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#fff', fontSize: '12px', cursor: 'pointer' }}
                      >
                        Sửa
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 4: NHÀ CUNG CẤP */}
      {activeTab === 'suppliers' && (
        <section className="admin-panel-card" style={{ marginTop: '12px' }}>
          <span className="eyebrow">Danh mục Nhà cung cấp (dbo.Supplier)</span>
          <h3 style={{ margin: '4px 0 14px', fontSize: '17px' }}>Quản lý Nhà cung cấp ({suppliers.length})</h3>
          <form onSubmit={handleSaveSupplier} style={{ background: '#f8fafc', padding: '14px', borderRadius: '10px', border: '1px solid #e2e8f0', marginBottom: '16px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px', alignItems: 'end' }}>
            <input value={supForm.supplierName} onChange={(e) => setSupForm({ ...supForm, supplierName: e.target.value })} placeholder="Tên nhà cung cấp" required style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }} />
            <input value={supForm.phone} onChange={(e) => setSupForm({ ...supForm, phone: e.target.value })} placeholder="Số điện thoại" style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }} />
            <input value={supForm.email} onChange={(e) => setSupForm({ ...supForm, email: e.target.value })} placeholder="Email liên hệ" style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }} />
            <input value={supForm.address} onChange={(e) => setSupForm({ ...supForm, address: e.target.value })} placeholder="Địa chỉ" style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }} />
            {editingSupId && (
              <select value={supForm.status} onChange={(e) => setSupForm({ ...supForm, status: e.target.value as 'Active' | 'Inactive' })} style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }}>
                <option value="Active">Đang hợp tác (Active)</option>
                <option value="Inactive">Ngưng hợp tác (Inactive)</option>
              </select>
            )}
            <div style={{ display: 'flex', gap: '8px' }}>
              {editingSupId && (
                <button type="button" onClick={() => { setEditingSupId(null); setSupForm({ supplierName: '', phone: '', email: '', address: '', status: 'Active' }) }} style={{ padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#fff', fontSize: '12px', cursor: 'pointer' }}>
                  Hủy
                </button>
              )}
              <button type="submit" disabled={saving} style={{ padding: '8px 16px', borderRadius: '8px', border: 0, background: '#0284c7', color: '#fff', fontWeight: 700, fontSize: '13px', cursor: 'pointer' }}>
                {editingSupId ? 'Lưu nhà cung cấp' : '+ Thêm nhà cung cấp'}
              </button>
            </div>
          </form>

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
              <thead>
                <tr style={{ background: '#f8fafc', borderBottom: '2px solid #e2e8f0', textAlign: 'left', color: '#475569' }}>
                  <th style={{ padding: '9px 10px' }}>Nhà cung cấp</th>
                  <th style={{ padding: '9px 10px' }}>Điện thoại</th>
                  <th style={{ padding: '9px 10px' }}>Email</th>
                  <th style={{ padding: '9px 10px' }}>Địa chỉ</th>
                  <th style={{ padding: '9px 10px', textAlign: 'right' }}>Phiếu nhập</th>
                  <th style={{ padding: '9px 10px', textAlign: 'center' }}>Trạng thái</th>
                  <th style={{ padding: '9px 10px', textAlign: 'right' }}>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {suppliers.map((s) => (
                  <tr key={s.supplierId} style={{ borderBottom: '1px solid #f1f5f9' }}>
                    <td style={{ padding: '9px 10px', fontWeight: 700, color: '#0f172a' }}>{s.supplierName}</td>
                    <td style={{ padding: '9px 10px', color: '#475569' }}>{s.phone || '—'}</td>
                    <td style={{ padding: '9px 10px', color: '#475569' }}>{s.email || '—'}</td>
                    <td style={{ padding: '9px 10px', color: '#64748b' }}>{s.address || '—'}</td>
                    <td style={{ padding: '9px 10px', textAlign: 'right', fontWeight: 600 }}>{s.receiptCount}</td>
                    <td style={{ padding: '9px 10px', textAlign: 'center' }}>
                      <span style={{ fontSize: '11px', fontWeight: 700, padding: '2px 8px', borderRadius: '999px', background: s.status === 'Active' ? '#dcfce7' : '#fee2e2', color: s.status === 'Active' ? '#15803d' : '#b91c1c' }}>
                        {s.status === 'Active' ? 'Đang hợp tác' : 'Ngưng'}
                      </span>
                    </td>
                    <td style={{ padding: '9px 10px', textAlign: 'right' }}>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingSupId(s.supplierId)
                          setSupForm({ supplierName: s.supplierName, phone: s.phone ?? '', email: s.email ?? '', address: s.address ?? '', status: s.status })
                        }}
                        style={{ padding: '4px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#fff', fontSize: '12px', cursor: 'pointer' }}
                      >
                        Sửa
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 5: PHƯƠNG THỨC THANH TOÁN */}
      {activeTab === 'payment-methods' && (
        <section className="admin-panel-card" style={{ marginTop: '12px' }}>
          <span className="eyebrow">Danh mục Thanh toán (dbo.PaymentMethod)</span>
          <h3 style={{ margin: '4px 0 14px', fontSize: '17px' }}>Phương thức thanh toán ({paymentMethods.length})</h3>
          {editingPmId && (
            <form onSubmit={handleSavePaymentMethod} style={{ background: '#f8fafc', padding: '14px', borderRadius: '10px', border: '1px solid #e2e8f0', marginBottom: '16px', display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
              <input value={pmForm.methodName} onChange={(e) => setPmForm({ ...pmForm, methodName: e.target.value })} required placeholder="Tên phương thức" style={{ flex: 1, minWidth: '200px', padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }} />
              <select value={pmForm.status} onChange={(e) => setPmForm({ ...pmForm, status: e.target.value as 'Active' | 'Inactive' })} style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }}>
                <option value="Active">Đang bật (Active)</option>
                <option value="Inactive">Tạm tắt (Inactive)</option>
              </select>
              <button type="button" onClick={() => setEditingPmId(null)} style={{ padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#fff', fontSize: '12px', cursor: 'pointer' }}>Hủy</button>
              <button type="submit" disabled={saving} style={{ padding: '8px 16px', borderRadius: '8px', border: 0, background: '#0284c7', color: '#fff', fontWeight: 700, fontSize: '13px', cursor: 'pointer' }}>Lưu</button>
            </form>
          )}
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
              <thead>
                <tr style={{ background: '#f8fafc', borderBottom: '2px solid #e2e8f0', textAlign: 'left', color: '#475569' }}>
                  <th style={{ padding: '9px 10px' }}>Mã</th>
                  <th style={{ padding: '9px 10px' }}>Tên phương thức</th>
                  <th style={{ padding: '9px 10px', textAlign: 'center' }}>Trạng thái</th>
                  <th style={{ padding: '9px 10px', textAlign: 'right' }}>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {paymentMethods.map((pm) => (
                  <tr key={pm.paymentMethodId} style={{ borderBottom: '1px solid #f1f5f9' }}>
                    <td style={{ padding: '9px 10px' }}><code>{pm.methodCode}</code></td>
                    <td style={{ padding: '9px 10px', fontWeight: 700, color: '#0f172a' }}>{pm.methodName}</td>
                    <td style={{ padding: '9px 10px', textAlign: 'center' }}>
                      <span style={{ fontSize: '11px', fontWeight: 700, padding: '2px 8px', borderRadius: '999px', background: pm.status === 'Active' ? '#dcfce7' : '#fee2e2', color: pm.status === 'Active' ? '#15803d' : '#b91c1c' }}>
                        {pm.status === 'Active' ? 'Đang bật' : 'Tạm tắt'}
                      </span>
                    </td>
                    <td style={{ padding: '9px 10px', textAlign: 'right' }}>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingPmId(pm.paymentMethodId)
                          setPmForm({ methodName: pm.methodName, status: pm.status })
                        }}
                        style={{ padding: '4px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#fff', fontSize: '12px', cursor: 'pointer' }}
                      >
                        Sửa
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  )
}
