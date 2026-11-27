import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import {
  createAdminCategoryAttribute,
  createCategory,
  deleteAdminCategoryAttribute,
  getAdminCategories,
  getAdminCategoryAttributes,
  updateAdminCategory,
  updateAdminCategoryAttribute,
} from '../api'
import type { AdminCategory, AdminCategoryAttribute } from '../types'

type Props = {
  roles: string[]
  token: string
}

export function AdminCategoriesPage({ roles, token }: Props) {
  const [categories, setCategories] = useState<AdminCategory[]>([])
  const [selectedId, setSelectedId] = useState<number>(0)
  const [attributes, setAttributes] = useState<AdminCategoryAttribute[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  // Form tạo danh mục mới
  const [newName, setNewName] = useState('')

  // Form sửa danh mục đang chọn
  const [editName, setEditName] = useState('')
  const [editSlug, setEditSlug] = useState('')
  const [editStatus, setEditStatus] = useState<'Active' | 'Inactive'>('Active')

  // Form tạo/sửa thuộc tính kỹ thuật của danh mục
  const [editingAttrId, setEditingAttrId] = useState<number | null>(null)
  const [attrName, setAttrName] = useState('')
  const [attrType, setAttrType] = useState<'Text' | 'Number' | 'Boolean'>('Text')
  const [attrUnit, setAttrUnit] = useState('')
  const [attrFilterable, setAttrFilterable] = useState(true)
  const [attrSearchable, setAttrSearchable] = useState(true)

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

  if (!token) return <div className="status-card error">Bạn cần đăng nhập để quản lý danh mục.</div>
  if (!canManage) return <div className="status-card error">Chỉ SystemAdmin mới có quyền quản lý danh mục.</div>

  return (
    <>
      <section className="section-heading">
        <div>
          <span className="eyebrow">Quản trị danh mục & thông số kỹ thuật</span>
          <h2>Quản lý Danh mục sản phẩm</h2>
          <p>Quản lý danh mục hàng điện gia dụng và cấu hình bộ thuộc tính kỹ thuật phục vụ lọc có cấu trúc & AI tìm kiếm.</p>
        </div>
      </section>

      {error && <div className="status-card error">{error}</div>}
      {success && <div className="status-card success">{success}</div>}

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(280px, 1fr) minmax(0, 1.8fr)', gap: '20px', alignItems: 'start', marginTop: '16px' }}>
        {/* Cột trái: Danh sách danh mục + thêm mới */}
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
                      /{cat.slug} · {cat.productCount} SP · {cat.attributeCount} thuộc tính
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

        {/* Cột phải: Chỉnh sửa danh mục & thuộc tính kỹ thuật */}
        {selectedCategory && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <section className="admin-panel-card" style={{ margin: 0 }}>
              <span className="eyebrow">Thông tin danh mục #{selectedCategory.id}</span>
              <h3 style={{ margin: '4px 0 14px', fontSize: '17px' }}>Cập nhật danh mục</h3>
              <form onSubmit={handleUpdateCategory} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px', alignItems: 'end' }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12px', fontWeight: 700, color: '#334155' }}>
                  Tên danh mục
                  <input
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    required
                    style={{ padding: '9px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }}
                  />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12px', fontWeight: 700, color: '#334155' }}>
                  Slug URL
                  <input
                    value={editSlug}
                    onChange={(e) => setEditSlug(e.target.value)}
                    required
                    style={{ padding: '9px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }}
                  />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12px', fontWeight: 700, color: '#334155' }}>
                  Trạng thái
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as 'Active' | 'Inactive')}
                    style={{ padding: '9px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }}
                  >
                    <option value="Active">Đang hiển thị (Active)</option>
                    <option value="Inactive">Tạm ẩn (Inactive)</option>
                  </select>
                </label>
                <button
                  type="submit"
                  disabled={saving}
                  style={{ padding: '10px 16px', borderRadius: '8px', border: 0, background: '#0f172a', color: '#fff', fontWeight: 700, cursor: 'pointer', fontSize: '13px' }}
                >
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
                  <input
                    value={attrName}
                    onChange={(e) => setAttrName(e.target.value)}
                    placeholder="Tên thuộc tính (VD: Công suất, Dung tích)"
                    required
                    style={{ padding: '8px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '13px' }}
                  />
                  <select
                    value={attrType}
                    onChange={(e) => setAttrType(e.target.value as 'Text' | 'Number' | 'Boolean')}
                    style={{ padding: '8px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '13px' }}
                  >
                    <option value="Text">Văn bản (Text)</option>
                    <option value="Number">Số (Number)</option>
                    <option value="Boolean">Có / Không (Boolean)</option>
                  </select>
                  <input
                    value={attrUnit}
                    onChange={(e) => setAttrUnit(e.target.value)}
                    placeholder="Đơn vị (W, lít, kg, inch...)"
                    style={{ padding: '8px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '13px' }}
                  />
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '10px', flexWrap: 'wrap', gap: '10px' }}>
                  <div style={{ display: 'flex', gap: '16px', fontSize: '13px', color: '#334155' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <input type="checkbox" checked={attrFilterable} onChange={(e) => setAttrFilterable(e.target.checked)} />
                      Cho phép lọc trên Storefront
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <input type="checkbox" checked={attrSearchable} onChange={(e) => setAttrSearchable(e.target.checked)} />
                      Dùng cho AI & Tìm kiếm
                    </label>
                  </div>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    {editingAttrId && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingAttrId(null)
                          setAttrName('')
                          setAttrUnit('')
                          setAttrType('Text')
                        }}
                        style={{ padding: '7px 12px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#fff', fontSize: '12px', cursor: 'pointer' }}
                      >
                        Hủy sửa
                      </button>
                    )}
                    <button
                      type="submit"
                      disabled={saving || !attrName.trim()}
                      style={{ padding: '7px 14px', borderRadius: '6px', border: 0, background: '#0284c7', color: '#fff', fontWeight: 700, fontSize: '12px', cursor: 'pointer' }}
                    >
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
                      <tr>
                        <td colSpan={7} style={{ textAlign: 'center', padding: '18px', color: '#64748b' }}>
                          Danh mục này chưa có thuộc tính kỹ thuật nào.
                        </td>
                      </tr>
                    ) : attributes.map((attr) => (
                      <tr key={attr.attributeId} style={{ borderBottom: '1px solid #f1f5f9' }}>
                        <td style={{ padding: '8px 10px', fontWeight: 600, color: '#0f172a' }}>{attr.attributeName}</td>
                        <td style={{ padding: '8px 10px', color: '#475569' }}>{attr.dataType}</td>
                        <td style={{ padding: '8px 10px', color: '#64748b' }}>{attr.unit || '—'}</td>
                        <td style={{ padding: '8px 10px', textAlign: 'center' }}>{attr.isFilterable ? '✅' : '—'}</td>
                        <td style={{ padding: '8px 10px', textAlign: 'center' }}>{attr.isSearchable ? '✅' : '—'}</td>
                        <td style={{ padding: '8px 10px', textAlign: 'right', color: '#64748b' }}>{attr.usageCount} SP</td>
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
    </>
  )
}
