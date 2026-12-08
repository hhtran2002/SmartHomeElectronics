import { useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import {
  createAdminPurchaseRequest,
  createAdminStockIn,
  createAdminStockOut,
  getAdminInventory,
  getAdminInventorySerials,
  getAdminPurchaseRequestOptions,
  getAdminPurchaseRequests,
  getAdminStockableSkus,
  getAdminStockMovements,
  getAdminSuppliers,
  getAdminWarehouses,
  reviewAdminPurchaseRequest,
} from '../api'
import type {
  AdminInventoryItem,
  AdminInventorySerial,
  AdminStockMovement,
  AdminStockableSku,
  AdminSupplier,
  AdminWarehouse,
  PurchaseRequest,
  PurchaseRequestReason,
} from '../types'
import { formatPrice } from '../utils'

type Props = {
  roles: string[]
  token: string
}

type FormMode = 'in' | 'out'
type ActiveTab = 'inventory' | 'purchase-requests'

type StockInLineItem = {
  id: string
  serialNumber: string
  costPrice: string
  modelYear: string
}

const emptyForm = {
  warehouseId: 0,
  skuId: 0,
  supplierId: 0,
  purchaseRequestId: 0,
  purchaseRequestCode: '',
  quantity: '1',
  reason: 'Adjustment',
  note: '',
}

function makeLineId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
}

function canManageInventory(roles: string[]) {
  return roles.includes('WarehouseStaff') || roles.includes('SystemAdmin')
}

function canAccessPurchaseRequests(roles: string[]) {
  return roles.includes('WarehouseStaff') || roles.includes('SystemAdmin') || roles.includes('OrderAdmin')
}

function serialStatusBadge(status: string) {
  switch (status) {
    case 'InStock':
      return { text: 'Trong kho', bg: '#dcfce7', color: '#15803d' }
    case 'Sold':
      return { text: 'Đã bán', bg: '#e0f2fe', color: '#0369a1' }
    case 'Returned':
      return { text: 'Hoàn trả', bg: '#fef3c7', color: '#b45309' }
    case 'Defective':
    case 'WrittenOff':
      return { text: status === 'WrittenOff' ? 'Xuất hủy/ĐC' : 'Lỗi / Hỏng', bg: '#fee2e2', color: '#b91c1c' }
    default:
      return { text: status, bg: '#f1f5f9', color: '#475569' }
  }
}

function prStatusBadge(status: PurchaseRequest['status']) {
  switch (status) {
    case 'Pending':
      return { text: 'Chờ duyệt', bg: '#fef3c7', color: '#b45309' }
    case 'Approved':
      return { text: 'Đã duyệt · Chờ nhập', bg: '#e0f2fe', color: '#0369a1' }
    case 'Completed':
      return { text: 'Đã nhập kho', bg: '#dcfce7', color: '#15803d' }
    case 'Rejected':
      return { text: 'Từ chối', bg: '#fee2e2', color: '#b91c1c' }
  }
}

function prReasonLabel(reason: string) {
  switch (reason) {
    case 'OutOfStock':
      return 'Hết hàng trong kho'
    case 'LowStock':
      return 'Tồn kho thấp dưới ngưỡng'
    case 'CustomerDemand':
      return 'Khách hàng có nhu cầu đặt mua'
    default:
      return 'Bổ sung tồn kho định kỳ'
  }
}

export function AdminInventoryPage({ roles, token }: Props) {
  const [activeTab, setActiveTab] = useState<ActiveTab>(canManageInventory(roles) ? 'inventory' : 'purchase-requests')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [form, setForm] = useState(emptyForm)
  const [stockInItems, setStockInItems] = useState<StockInLineItem[]>([
    { id: makeLineId(), serialNumber: '', costPrice: '', modelYear: String(new Date().getFullYear()) },
  ])
  const [inventory, setInventory] = useState<AdminInventoryItem[]>([])
  const [loading, setLoading] = useState(true)
  const [mode, setMode] = useState<FormMode>('in')
  const [movements, setMovements] = useState<AdminStockMovement[]>([])
  const [saving, setSaving] = useState(false)
  const [stockableSkus, setStockableSkus] = useState<AdminStockableSku[]>([])
  const [warehouses, setWarehouses] = useState<AdminWarehouse[]>([])
  const [suppliers, setSuppliers] = useState<AdminSupplier[]>([])

  // Serial dropdown state per inventory row
  const [expandedInventoryId, setExpandedInventoryId] = useState<number | null>(null)
  const [serialsByKey, setSerialsByKey] = useState<Record<string, AdminInventorySerial[]>>({})
  const [loadingSerialsKey, setLoadingSerialsKey] = useState<string | null>(null)
  const [serialStatusFilter, setSerialStatusFilter] = useState<'InStock' | 'All'>('InStock')

  // Purchase request state
  const [purchaseRequests, setPurchaseRequests] = useState<PurchaseRequest[]>([])
  const [prStatusFilter, setPrStatusFilter] = useState<string>('All')
  const [prForm, setPrForm] = useState({
    warehouseId: 0,
    skuId: 0,
    supplierId: 0,
    requestedQuantity: '5',
    reason: 'LowStock' as PurchaseRequestReason,
    customerNote: '',
  })
  const [prSaving, setPrSaving] = useState(false)

  // Search, pagination & modals
  const [inventorySearch, setInventorySearch] = useState('')
  const [inventoryPage, setInventoryPage] = useState(1)
  const [movementsPage, setMovementsPage] = useState(1)
  const [skuSearchQuery, setSkuSearchQuery] = useState('')
  const [skuDropdownOpen, setSkuDropdownOpen] = useState(false)
  const [selectedMovement, setSelectedMovement] = useState<AdminStockMovement | null>(null)
  const [showHistoryModal, setShowHistoryModal] = useState(false)
  const [costWarning, setCostWarning] = useState('')

  const selectedItem = useMemo(
    () => inventory.find((item) =>
      Number(item.skuId) === Number(form.skuId)
      && Number(item.warehouseId) === Number(form.warehouseId),
    ),
    [form.skuId, form.warehouseId, inventory],
  )
  const selectedStockableSku = useMemo(
    () => stockableSkus.find((item) => Number(item.skuId) === Number(form.skuId)),
    [form.skuId, stockableSkus],
  )

  const filteredInventory = useMemo(() => {
    if (!inventorySearch.trim()) return inventory
    const query = inventorySearch.toLowerCase()
    return inventory.filter((item) =>
      item.productName.toLowerCase().includes(query)
      || item.skuCode.toLowerCase().includes(query)
      || item.brandName.toLowerCase().includes(query)
      || item.categoryName.toLowerCase().includes(query),
    )
  }, [inventory, inventorySearch])

  const inventoryPageSize = 10
  const totalInventoryPages = Math.max(1, Math.ceil(filteredInventory.length / inventoryPageSize))
  const paginatedInventory = useMemo(() => {
    const start = (inventoryPage - 1) * inventoryPageSize
    return filteredInventory.slice(start, start + inventoryPageSize)
  }, [inventoryPage, filteredInventory])

  useEffect(() => {
    if (inventoryPage > totalInventoryPages) setInventoryPage(totalInventoryPages)
  }, [inventoryPage, totalInventoryPages])

  const movementsPageSize = 10
  const totalMovementPages = Math.max(1, Math.ceil(movements.length / movementsPageSize))
  const paginatedMovements = useMemo(() => {
    const start = (movementsPage - 1) * movementsPageSize
    return movements.slice(start, start + movementsPageSize)
  }, [movementsPage, movements])

  useEffect(() => {
    if (movementsPage > totalMovementPages) setMovementsPage(totalMovementPages)
  }, [movementsPage, totalMovementPages])

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement
      if (!target.closest('.sku-select-container')) {
        setSkuDropdownOpen(false)
      }
    }
    document.addEventListener('click', handleOutsideClick)
    return () => document.removeEventListener('click', handleOutsideClick)
  }, [])

  const filteredSkusForSelect = useMemo(() => {
    const list = mode === 'in' ? stockableSkus : inventory
    const activeSku = list.find((item) => Number(item.skuId) === Number(form.skuId))
    const selectedText = activeSku ? `${activeSku.skuCode} · ${activeSku.productName}` : ''
    if (!skuSearchQuery.trim() || selectedText === skuSearchQuery) return list
    const query = skuSearchQuery.toLowerCase()
    return list.filter((item) =>
      item.skuCode.toLowerCase().includes(query)
      || item.productName.toLowerCase().includes(query),
    )
  }, [mode, stockableSkus, inventory, skuSearchQuery, form.skuId])

  const filteredPurchaseRequests = useMemo(() => {
    if (prStatusFilter === 'All') return purchaseRequests
    return purchaseRequests.filter((pr) => pr.status === prStatusFilter)
  }, [purchaseRequests, prStatusFilter])

  const pendingPrCount = useMemo(
    () => purchaseRequests.filter((pr) => pr.status === 'Pending' || pr.status === 'Approved').length,
    [purchaseRequests],
  )

  const stockInSummary = useMemo(() => {
    const validCosts = stockInItems.map((i) => Number(i.costPrice)).filter((n) => Number.isFinite(n) && n > 0)
    const total = validCosts.reduce((sum, n) => sum + n, 0)
    const avg = validCosts.length > 0 ? total / validCosts.length : 0
    return { count: stockInItems.length, total, avg }
  }, [stockInItems])

  async function loadSerialsForRow(warehouseId: number, skuId: number, status: 'InStock' | 'All' = serialStatusFilter) {
    const key = `${warehouseId}-${skuId}`
    setLoadingSerialsKey(key)
    try {
      const res = await getAdminInventorySerials(warehouseId, skuId, token, status === 'All' ? undefined : 'InStock')
      setSerialsByKey((prev) => ({ ...prev, [key]: res.data }))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được danh sách mã Serial.')
    } finally {
      setLoadingSerialsKey(null)
    }
  }

  async function toggleExpandRow(item: AdminInventoryItem) {
    if (expandedInventoryId === item.inventoryId) {
      setExpandedInventoryId(null)
      return
    }
    setExpandedInventoryId(item.inventoryId)
    await loadSerialsForRow(item.warehouseId, item.skuId, serialStatusFilter)
  }

  async function loadData() {
    setLoading(true)
    setError('')
    try {
      const [prPayload] = await Promise.all([getAdminPurchaseRequests(token)])
      setPurchaseRequests(prPayload.data)

      if (!canManageInventory(roles)) {
        const opts = await getAdminPurchaseRequestOptions(token)
        setWarehouses(opts.data.warehouses)
        setSuppliers(opts.data.suppliers)
        setStockableSkus(opts.data.skus)
        const firstWarehouseId = opts.data.warehouses[0]?.warehouseId ?? 0
        const firstSku = opts.data.skus[0]
        if (firstWarehouseId && prForm.warehouseId === 0) {
          setPrForm((prev) => ({
            ...prev,
            warehouseId: Number(firstWarehouseId),
            skuId: firstSku ? Number(firstSku.skuId) : prev.skuId,
          }))
        }
      }

      if (canManageInventory(roles)) {
        const [warehousePayload, supplierPayload, inventoryPayload, movementPayload, skuPayload] = await Promise.all([
          getAdminWarehouses(token),
          getAdminSuppliers(token),
          getAdminInventory(token),
          getAdminStockMovements(token),
          getAdminStockableSkus(token),
        ])
        setWarehouses(warehousePayload.data)
        setSuppliers(supplierPayload.data)
        setInventory(inventoryPayload.data)
        setMovements(movementPayload.data)
        setStockableSkus(skuPayload.data)

        const firstWarehouseId = warehousePayload.data[0]?.warehouseId ?? 0
        const firstSku = skuPayload.data[0]
        if (firstWarehouseId && prForm.warehouseId === 0) {
          setPrForm((prev) => ({
            ...prev,
            warehouseId: Number(firstWarehouseId),
            skuId: firstSku ? Number(firstSku.skuId) : prev.skuId,
          }))
        }

        const firstItem = inventoryPayload.data[0]
        if (firstItem && form.warehouseId === 0 && form.skuId === 0) {
          const matchedSku = skuPayload.data.find((s) => Number(s.skuId) === Number(firstItem.skuId))
          setForm((current) => ({
            ...current,
            warehouseId: Number(firstItem.warehouseId),
            skuId: Number(firstItem.skuId),
          }))
          setSkuSearchQuery(`${firstItem.skuCode} · ${firstItem.productName}`)
          setStockInItems([
            {
              id: makeLineId(),
              serialNumber: '',
              costPrice: matchedSku?.lastUnitCost ? String(matchedSku.lastUnitCost) : '',
              modelYear: matchedSku?.defaultModelYear ? String(matchedSku.defaultModelYear) : String(new Date().getFullYear()),
            },
          ])
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được dữ liệu kho.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (!token || !canAccessPurchaseRequests(roles)) return
    void loadData()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roles, token])

  function resizeStockInRows(targetCount: number, skuOverride?: AdminStockableSku) {
    const safeCount = Math.max(1, Math.min(50, Math.floor(targetCount)))
    const skuRef = skuOverride ?? selectedStockableSku
    const fallbackYear = skuRef?.defaultModelYear ? String(skuRef.defaultModelYear) : String(new Date().getFullYear())
    const fallbackCost = skuRef?.lastUnitCost ? String(skuRef.lastUnitCost) : ''

    setStockInItems((current) => {
      if (safeCount === current.length) return current
      if (safeCount < current.length) return current.slice(0, safeCount)
      const lastRow = current[current.length - 1]
      const suggestedCost = lastRow?.costPrice || fallbackCost
      const suggestedYear = lastRow?.modelYear || fallbackYear
      const extras: StockInLineItem[] = Array.from({ length: safeCount - current.length }, () => ({
        id: makeLineId(),
        serialNumber: '',
        costPrice: suggestedCost,
        modelYear: suggestedYear,
      }))
      return [...current, ...extras]
    })
  }

  function updateStockInRow(index: number, patch: Partial<StockInLineItem>) {
    setStockInItems((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)))
    setCostWarning('')
  }

  function copyPrevCost(index: number) {
    if (index <= 0) return
    const prev = stockInItems[index - 1]
    if (!prev?.costPrice) return
    updateStockInRow(index, { costPrice: prev.costPrice, modelYear: prev.modelYear || stockInItems[index].modelYear })
  }

  function applyFirstCostToAll() {
    const first = stockInItems[0]
    if (!first?.costPrice) return
    setStockInItems((current) => current.map((row) => ({ ...row, costPrice: first.costPrice })))
    setCostWarning('')
  }

  function addSingleStockInRow() {
    if (stockInItems.length >= 50) return
    resizeStockInRows(stockInItems.length + 1)
    setForm((current) => ({ ...current, quantity: String(stockInItems.length + 1) }))
  }

  function removeStockInRow(index: number) {
    if (stockInItems.length <= 1) return
    setStockInItems((current) => current.filter((_, i) => i !== index))
    setForm((current) => ({ ...current, quantity: String(stockInItems.length - 1) }))
    setCostWarning('')
  }

  function selectSkuForForm(skuId: number, label: string) {
    const matchedSku = stockableSkus.find((s) => Number(s.skuId) === Number(skuId))
    setForm((current) => ({ ...current, skuId: Number(skuId) }))
    setCostWarning('')
    setSkuSearchQuery(label)
    if (mode === 'in' && matchedSku) {
      setStockInItems((current) =>
        current.map((row) => ({
          ...row,
          costPrice: row.costPrice || (matchedSku.lastUnitCost ? String(matchedSku.lastUnitCost) : ''),
          modelYear: matchedSku.defaultModelYear ? String(matchedSku.defaultModelYear) : row.modelYear,
        })),
      )
    }
  }

  async function saveInventory(costWarningAccepted = false) {
    setSaving(true)
    setError('')
    setSuccess('')

    try {
      if (mode === 'in') {
        const payload = await createAdminStockIn({
          warehouseId: Number(form.warehouseId),
          skuId: Number(form.skuId),
          supplierId: form.supplierId > 0 ? Number(form.supplierId) : null,
          purchaseRequestId: form.purchaseRequestId > 0 ? Number(form.purchaseRequestId) : null,
          items: stockInItems.map((item) => ({
            serialNumber: item.serialNumber.trim(),
            costPrice: Number(item.costPrice),
            modelYear: item.modelYear.trim() ? Number(item.modelYear) : null,
          })),
          costWarningAccepted,
          note: form.note,
        }, token)
        setSuccess(
          `Đã tạo phiếu nhập ${payload.data.receiptCode} (${payload.data.quantity} máy · S/N: ${payload.data.serialNumbers.slice(0, 3).join(', ')}${payload.data.serialNumbers.length > 3 ? '...' : ''}).`,
        )

        const expandedRow = inventory.find((i) => i.inventoryId === expandedInventoryId)
        setForm((current) => ({
          ...current,
          quantity: '1',
          note: '',
          purchaseRequestId: 0,
          purchaseRequestCode: '',
        }))
        setStockInItems([
          {
            id: makeLineId(),
            serialNumber: '',
            costPrice: stockInItems[stockInItems.length - 1]?.costPrice || '',
            modelYear: selectedStockableSku?.defaultModelYear ? String(selectedStockableSku.defaultModelYear) : String(new Date().getFullYear()),
          },
        ])
        setCostWarning('')
        await loadData()
        if (expandedRow) {
          await loadSerialsForRow(expandedRow.warehouseId, expandedRow.skuId, serialStatusFilter)
        }
      } else {
        const payload = await createAdminStockOut({
          warehouseId: Number(form.warehouseId),
          skuId: Number(form.skuId),
          quantity: Number(form.quantity),
          reason: form.reason,
          note: form.note,
        }, token)
        setSuccess(`Đã tạo phiếu xuất ${payload.data.receiptCode}.`)
        setForm((current) => ({ ...current, quantity: '1', note: '' }))
        await loadData()
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không lưu được phiếu kho.')
    } finally {
      setSaving(false)
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setError('')
    setSuccess('')

    if (mode === 'in') {
      if (!selectedStockableSku) {
        setError('Vui lòng chọn SKU hợp lệ trước khi nhập kho.')
        return
      }
      if (stockInItems.length === 0) {
        setError('Vui lòng nhập ít nhất 1 sản phẩm kèm mã Serial (S/N).')
        return
      }

      const seen = new Set<string>()
      const warnings: string[] = []
      for (let i = 0; i < stockInItems.length; i++) {
        const row = stockInItems[i]
        const sn = row.serialNumber.trim()
        if (!sn) {
          setError(`Dòng #${i + 1}: Vui lòng nhập mã Serial (S/N) thực tế trên sản phẩm.`)
          return
        }
        const key = sn.toUpperCase()
        if (seen.has(key)) {
          setError(`Mã Serial "${sn}" bị trùng ở dòng #${i + 1}. Mỗi sản phẩm vật lý phải có mã S/N duy nhất.`)
          return
        }
        seen.add(key)

        const cost = Number(row.costPrice)
        if (!row.costPrice.trim() || !Number.isFinite(cost) || cost <= 0) {
          setError(`Dòng #${i + 1} (${sn}): Giá nhập phải lớn hơn 0.`)
          return
        }
        if (cost > selectedStockableSku.sellingPrice) {
          warnings.push(`#${i + 1} (${sn}): giá nhập ${formatPrice(cost)} > giá bán ${formatPrice(selectedStockableSku.sellingPrice)}`)
        } else if (cost <= selectedStockableSku.sellingPrice * 0.8) {
          warnings.push(`#${i + 1} (${sn}): giá nhập ${formatPrice(cost)} ≤ 80% giá bán ${formatPrice(selectedStockableSku.sellingPrice)}`)
        }
      }

      if (warnings.length > 0) {
        setCostWarning(`Phát hiện ${warnings.length} máy có giá nhập bất thường: ${warnings.slice(0, 2).join('; ')}${warnings.length > 2 ? '...' : ''}.`)
        return
      }
    } else {
      const quantity = Number(form.quantity)
      if (!Number.isInteger(quantity) || quantity <= 0) {
        setError('Số lượng xuất phải là số nguyên lớn hơn 0.')
        return
      }
    }

    await saveInventory(false)
  }

  function chooseItem(item: AdminInventoryItem) {
    setForm((current) => ({
      ...current,
      warehouseId: Number(item.warehouseId),
      skuId: Number(item.skuId),
    }))
    setCostWarning('')
    setSkuSearchQuery(`${item.skuCode} · ${item.productName}`)
    const matchedSku = stockableSkus.find((s) => Number(s.skuId) === Number(item.skuId))
    if (matchedSku) {
      setStockInItems((current) =>
        current.map((row) => ({
          ...row,
          costPrice: matchedSku.lastUnitCost ? String(matchedSku.lastUnitCost) : row.costPrice,
          modelYear: matchedSku.defaultModelYear ? String(matchedSku.defaultModelYear) : row.modelYear,
        })),
      )
    }
  }

  function openPurchaseRequestFromLowStock(item: AdminInventoryItem) {
    setPrForm({
      warehouseId: item.warehouseId,
      skuId: item.skuId,
      supplierId: 0,
      requestedQuantity: String(Math.max(5, item.reorderLevel * 2 - item.availableQuantity)),
      reason: item.availableQuantity <= 0 ? 'OutOfStock' : 'LowStock',
      customerNote: `Đề xuất bổ sung tồn kho cho ${item.productName} (hiện khả dụng: ${item.availableQuantity}).`,
    })
    setActiveTab('purchase-requests')
  }

  function startStockInFromPurchaseRequest(pr: PurchaseRequest) {
    const matchedSku = stockableSkus.find((s) => Number(s.skuId) === Number(pr.skuId))
    setActiveTab('inventory')
    setMode('in')
    setForm((current) => ({
      ...current,
      warehouseId: pr.warehouseId,
      skuId: pr.skuId,
      supplierId: pr.supplierId ?? 0,
      purchaseRequestId: pr.purchaseRequestId,
      purchaseRequestCode: pr.requestCode,
      quantity: String(pr.requestedQuantity),
      note: `Nhập hàng theo phiếu đề xuất ${pr.requestCode}${pr.customerNote ? ` — ${pr.customerNote}` : ''}`,
    }))
    setSkuSearchQuery(`${pr.skuCode} · ${pr.productName}`)
    const qty = Math.max(1, Math.min(50, pr.requestedQuantity))
    const defaultCost = matchedSku?.lastUnitCost ? String(matchedSku.lastUnitCost) : ''
    const defaultYear = matchedSku?.defaultModelYear ? String(matchedSku.defaultModelYear) : String(new Date().getFullYear())
    setStockInItems(
      Array.from({ length: qty }, () => ({
        id: makeLineId(),
        serialNumber: '',
        costPrice: defaultCost,
        modelYear: defaultYear,
      })),
    )
    setCostWarning('')
    setSuccess(`Đã điền sẵn ${qty} dòng nhập kho từ phiếu đề xuất ${pr.requestCode}. Vui lòng nhập mã S/N thực tế từng máy.`)
  }

  async function handleCreatePurchaseRequest(e: FormEvent) {
    e.preventDefault()
    setError('')
    setSuccess('')
    const qty = Number(prForm.requestedQuantity)
    if (!prForm.warehouseId || !prForm.skuId || !Number.isInteger(qty) || qty <= 0) {
      setError('Vui lòng chọn kho, sản phẩm (SKU) và số lượng đề xuất > 0.')
      return
    }
    setPrSaving(true)
    try {
      const res = await createAdminPurchaseRequest({
        warehouseId: prForm.warehouseId,
        skuId: prForm.skuId,
        supplierId: prForm.supplierId > 0 ? prForm.supplierId : null,
        requestedQuantity: qty,
        reason: prForm.reason,
        customerNote: prForm.customerNote.trim() || undefined,
      }, token)
      setSuccess(`Đã tạo phiếu đề xuất nhập hàng ${res.data.requestCode}.`)
      setPrForm((prev) => ({ ...prev, requestedQuantity: '5', customerNote: '' }))
      const refreshed = await getAdminPurchaseRequests(token)
      setPurchaseRequests(refreshed.data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tạo được phiếu đề xuất nhập hàng.')
    } finally {
      setPrSaving(false)
    }
  }

  async function handleReviewPurchaseRequest(pr: PurchaseRequest, action: 'Approved' | 'Rejected') {
    let rejectedReason: string | undefined
    if (action === 'Rejected') {
      const input = window.prompt(`Nhập lý do từ chối phiếu ${pr.requestCode}:`, 'Tạm hoãn nhập hàng')
      if (input === null) return
      rejectedReason = input.trim() || 'Không duyệt nhập hàng'
    }
    setError('')
    setSuccess('')
    try {
      await reviewAdminPurchaseRequest(pr.purchaseRequestId, { action, rejectedReason }, token)
      setSuccess(action === 'Approved' ? `Đã duyệt phiếu đề xuất ${pr.requestCode}.` : `Đã từ chối phiếu ${pr.requestCode}.`)
      const refreshed = await getAdminPurchaseRequests(token)
      setPurchaseRequests(refreshed.data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không cập nhật được trạng thái phiếu đề xuất.')
    }
  }

  if (!token) {
    return <div className="status-card error">Bạn cần đăng nhập trước khi quản lý kho.</div>
  }

  if (!canAccessPurchaseRequests(roles)) {
    return <div className="status-card error">Tài khoản hiện tại chưa có quyền quản lý kho hoặc đề xuất nhập hàng.</div>
  }

  return (
    <>
      <section className="section-heading" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '16px' }}>
        <div>
          <span className="eyebrow">Quản lý kho & Đích danh theo mã Serial (S/N)</span>
          <h2>{activeTab === 'inventory' ? 'Tồn kho từng máy & Nhập / Xuất kho' : 'Phiếu đề xuất mua hàng / nhập hàng'}</h2>
          <p>
            {activeTab === 'inventory'
              ? 'Bấm vào từng sản phẩm để xổ danh sách máy theo mã S/N, đời sản phẩm và giá vốn nhập riêng.'
              : 'Lập phiếu đề xuất nhập hàng khi kho hết / tồn thấp hoặc khách hàng có nhu cầu đặt sản phẩm chưa có sẵn.'}
          </p>
        </div>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          {canManageInventory(roles) && (
            <button
              type="button"
              onClick={() => setActiveTab('inventory')}
              style={{
                padding: '10px 18px',
                borderRadius: '999px',
                fontSize: '13px',
                fontWeight: 800,
                border: activeTab === 'inventory' ? '0' : '1px solid #cbd5e1',
                background: activeTab === 'inventory' ? '#0f172a' : '#ffffff',
                color: activeTab === 'inventory' ? '#ffffff' : '#334155',
                cursor: 'pointer',
              }}
            >
              📦 Tồn kho & Nhập/Xuất S/N
            </button>
          )}
          <button
            type="button"
            onClick={() => setActiveTab('purchase-requests')}
            style={{
              padding: '10px 18px',
              borderRadius: '999px',
              fontSize: '13px',
              fontWeight: 800,
              border: activeTab === 'purchase-requests' ? '0' : '1px solid #cbd5e1',
              background: activeTab === 'purchase-requests' ? '#0f172a' : '#ffffff',
              color: activeTab === 'purchase-requests' ? '#ffffff' : '#334155',
              cursor: 'pointer',
            }}
          >
            📝 Đề xuất nhập hàng {pendingPrCount > 0 ? `(${pendingPrCount})` : ''}
          </button>
          {canManageInventory(roles) && (
            <button
              className="primary-link"
              style={{
                padding: '10px 18px',
                borderRadius: '999px',
                fontSize: '13px',
                height: 'auto',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                background: 'linear-gradient(135deg, #0ea5e9, #0284c7)',
                color: '#ffffff',
                border: 0,
                cursor: 'pointer',
                fontWeight: 800,
              }}
              onClick={() => setShowHistoryModal(true)}
              type="button"
            >
              📜 Nhật ký kho
            </button>
          )}
        </div>
      </section>

      {error && <div className="status-card error">{error}</div>}
      {success && <div className="status-card success">{success}</div>}

      {activeTab === 'inventory' && canManageInventory(roles) && (
        <section className="admin-inventory-layout">
          <div className="admin-inventory-list">
            <div style={{ marginBottom: '14px', display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
              <input
                type="text"
                placeholder="Tìm sản phẩm, SKU, hãng trong kho..."
                value={inventorySearch}
                onChange={(e) => {
                  setInventorySearch(e.target.value)
                  setInventoryPage(1)
                }}
                style={{
                  flex: 1,
                  minWidth: '220px',
                  padding: '10px 14px',
                  borderRadius: '12px',
                  border: '1px solid var(--blue-100)',
                  outline: 'none',
                  fontSize: '13px',
                }}
              />
              <small style={{ color: '#64748b', fontSize: '12px' }}>
                💡 Bấm <strong>Xem S/N</strong> để xổ từng máy vật lý
              </small>
            </div>

            {loading ? (
              <div className="status-card">Đang tải tồn kho...</div>
            ) : filteredInventory.length === 0 ? (
              <div className="status-card">Không tìm thấy sản phẩm nào.</div>
            ) : (
              paginatedInventory.map((item) => {
                const isExpanded = expandedInventoryId === item.inventoryId
                const serialKey = `${item.warehouseId}-${item.skuId}`
                const serialList = serialsByKey[serialKey] ?? []
                const isLoadingSerials = loadingSerialsKey === serialKey
                const isLow = item.availableQuantity <= item.reorderLevel

                return (
                  <div
                    key={item.inventoryId}
                    style={{
                      background: '#ffffff',
                      border: selectedItem?.inventoryId === item.inventoryId ? '2px solid #0284c7' : '1px solid #e2e8f0',
                      borderRadius: '16px',
                      marginBottom: '10px',
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'minmax(0, 1.8fr) auto auto auto auto',
                        gap: '12px',
                        alignItems: 'center',
                        padding: '14px 16px',
                        cursor: 'pointer',
                        background: isExpanded ? '#f8fafc' : '#ffffff',
                      }}
                      onClick={() => chooseItem(item)}
                    >
                      <div style={{ minWidth: 0 }}>
                        <strong style={{ display: 'block', color: '#0f172a', fontSize: '14px' }}>{item.productName}</strong>
                        <small style={{ color: '#64748b', fontSize: '12px' }}>
                          {item.categoryName} · {item.brandName} · SKU <code>{item.skuCode}</code> · {item.warehouseName}
                        </small>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <strong style={{ display: 'block', color: '#0f172a', fontSize: '15px' }}>{item.availableQuantity}</strong>
                        <small style={{ color: '#64748b', fontSize: '11px' }}>Khả dụng</small>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <strong style={{ display: 'block', color: '#334155', fontSize: '15px' }}>{item.quantityOnHand}</strong>
                        <small style={{ color: '#64748b', fontSize: '11px' }}>Tồn thực</small>
                      </div>
                      <div>
                        <span className={isLow ? 'stock-badge danger' : 'stock-badge'}>
                          {item.availableQuantity <= 0 ? 'Hết hàng' : isLow ? 'Tồn thấp' : 'Ổn'}
                        </span>
                      </div>
                      <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }} onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => void toggleExpandRow(item)}
                          style={{
                            padding: '6px 10px',
                            borderRadius: '8px',
                            border: '1px solid #bae6fd',
                            background: isExpanded ? '#0284c7' : '#f0f9ff',
                            color: isExpanded ? '#ffffff' : '#0369a1',
                            fontSize: '12px',
                            fontWeight: 700,
                            cursor: 'pointer',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {isExpanded ? '▴ Ẩn S/N' : `▾ Xem S/N (${item.serialInStockCount ?? 0})`}
                        </button>
                        {isLow && (
                          <button
                            type="button"
                            onClick={() => openPurchaseRequestFromLowStock(item)}
                            title="Tạo phiếu đề xuất nhập hàng cho sản phẩm này"
                            style={{
                              padding: '6px 9px',
                              borderRadius: '8px',
                              border: '1px solid #fde68a',
                              background: '#fffbeb',
                              color: '#b45309',
                              fontSize: '11px',
                              fontWeight: 700,
                              cursor: 'pointer',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            + Đề xuất nhập
                          </button>
                        )}
                      </div>
                    </div>

                    {isExpanded && (
                      <div style={{ borderTop: '1px solid #e2e8f0', padding: '12px 16px', background: '#f8fafc' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
                          <span style={{ fontSize: '12px', fontWeight: 700, color: '#334155' }}>
                            📟 Danh sách thiết bị vật lý theo mã S/N — Giá vốn TB: {formatPrice(item.averageUnitCost)}
                          </span>
                          <div style={{ display: 'flex', gap: '6px' }}>
                            <button
                              type="button"
                              onClick={() => {
                                setSerialStatusFilter('InStock')
                                void loadSerialsForRow(item.warehouseId, item.skuId, 'InStock')
                              }}
                              style={{
                                padding: '4px 10px',
                                borderRadius: '999px',
                                fontSize: '11px',
                                fontWeight: 700,
                                border: '1px solid #cbd5e1',
                                background: serialStatusFilter === 'InStock' ? '#0f172a' : '#fff',
                                color: serialStatusFilter === 'InStock' ? '#fff' : '#475569',
                                cursor: 'pointer',
                              }}
                            >
                              Đang trong kho ({item.serialInStockCount ?? 0})
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setSerialStatusFilter('All')
                                void loadSerialsForRow(item.warehouseId, item.skuId, 'All')
                              }}
                              style={{
                                padding: '4px 10px',
                                borderRadius: '999px',
                                fontSize: '11px',
                                fontWeight: 700,
                                border: '1px solid #cbd5e1',
                                background: serialStatusFilter === 'All' ? '#0f172a' : '#fff',
                                color: serialStatusFilter === 'All' ? '#fff' : '#475569',
                                cursor: 'pointer',
                              }}
                            >
                              Tất cả ({item.totalSerialCount ?? 0})
                            </button>
                          </div>
                        </div>

                        {isLoadingSerials ? (
                          <div style={{ fontSize: '12px', color: '#64748b', padding: '10px 0' }}>Đang tải danh sách mã S/N...</div>
                        ) : serialList.length === 0 ? (
                          <div style={{ fontSize: '12px', color: '#64748b', padding: '10px 0' }}>
                            Chưa có mã S/N nào phù hợp bộ lọc này.
                          </div>
                        ) : (
                          <div style={{ overflowX: 'auto', maxHeight: '260px', overflowY: 'auto', background: '#fff', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
                            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                              <thead>
                                <tr style={{ background: '#f1f5f9', color: '#475569', textAlign: 'left', borderBottom: '1px solid #e2e8f0' }}>
                                  <th style={{ padding: '7px 10px' }}>#</th>
                                  <th style={{ padding: '7px 10px' }}>Mã Serial (S/N)</th>
                                  <th style={{ padding: '7px 10px' }}>Đời</th>
                                  <th style={{ padding: '7px 10px', textAlign: 'right' }}>Giá nhập riêng</th>
                                  <th style={{ padding: '7px 10px', textAlign: 'center' }}>Trạng thái</th>
                                  <th style={{ padding: '7px 10px' }}>Phiếu nhập / Đơn</th>
                                  <th style={{ padding: '7px 10px' }}>Ngày nhập</th>
                                </tr>
                              </thead>
                              <tbody>
                                {serialList.map((s, idx) => {
                                  const badge = serialStatusBadge(s.status)
                                  return (
                                    <tr key={s.serialId} style={{ borderBottom: '1px solid #f1f5f9' }}>
                                      <td style={{ padding: '6px 10px', color: '#94a3b8' }}>{idx + 1}</td>
                                      <td style={{ padding: '6px 10px' }}>
                                        <code style={{ background: '#f1f5f9', padding: '2px 6px', borderRadius: '4px', fontWeight: 700, color: '#0f172a' }}>
                                          {s.serialNumber}
                                        </code>
                                      </td>
                                      <td style={{ padding: '6px 10px', color: '#334155', fontWeight: 600 }}>
                                        {s.modelYear ?? '—'}
                                      </td>
                                      <td style={{ padding: '6px 10px', textAlign: 'right', fontWeight: 700, color: '#0f172a' }}>
                                        {formatPrice(s.costPrice)}
                                      </td>
                                      <td style={{ padding: '6px 10px', textAlign: 'center' }}>
                                        <span style={{
                                          display: 'inline-block',
                                          padding: '2px 8px',
                                          borderRadius: '999px',
                                          fontSize: '11px',
                                          fontWeight: 700,
                                          background: badge.bg,
                                          color: badge.color,
                                        }}>
                                          {badge.text}
                                        </span>
                                      </td>
                                      <td style={{ padding: '6px 10px', color: '#475569' }}>
                                        {s.orderCode ? (
                                          <span style={{ color: '#0284c7', fontWeight: 600 }}>Đơn {s.orderCode}</span>
                                        ) : s.stockInReceiptCode ? (
                                          <span>Phiếu {s.stockInReceiptCode}</span>
                                        ) : '—'}
                                      </td>
                                      <td style={{ padding: '6px 10px', color: '#64748b', whiteSpace: 'nowrap' }}>
                                        {new Date(s.createdAt).toLocaleDateString('vi-VN')}
                                      </td>
                                    </tr>
                                  )
                                })}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )
              })
            )}

            {!loading && filteredInventory.length > 0 && (
              <div className="admin-pagination" style={{ display: 'flex', justifyContent: 'center', gap: '8px', marginTop: '12px', padding: '10px', background: '#ffffff', border: '1px solid var(--blue-100)', borderRadius: '16px' }}>
                <button disabled={inventoryPage <= 1} onClick={() => setInventoryPage((current) => current - 1)} style={{ padding: '6px 12px', borderRadius: '999px', border: '1px solid var(--blue-200)', background: '#ffffff', cursor: 'pointer' }}>
                  Trước
                </button>
                <span style={{ fontSize: '12px', color: '#64748b', fontWeight: 800 }}>Trang {inventoryPage} / {totalInventoryPages} · {filteredInventory.length} mục</span>
                <button disabled={inventoryPage >= totalInventoryPages} onClick={() => setInventoryPage((current) => current + 1)} style={{ padding: '6px 12px', borderRadius: '999px', border: '1px solid var(--blue-200)', background: '#ffffff', cursor: 'pointer' }}>
                  Sau
                </button>
              </div>
            )}
          </div>

          <aside className="admin-stock-card">
            <div className="mode-tabs">
              <button
                className={mode === 'in' ? 'active' : ''}
                type="button"
                onClick={() => {
                  setMode('in')
                  setForm((current) => ({ ...current, skuId: 0 }))
                  setCostWarning('')
                  setSkuSearchQuery('')
                }}
              >
                Nhập kho (theo S/N)
              </button>
              <button
                className={mode === 'out' ? 'active' : ''}
                type="button"
                onClick={() => {
                  setMode('out')
                  setForm((current) => ({ ...current, skuId: 0, purchaseRequestId: 0, purchaseRequestCode: '' }))
                  setCostWarning('')
                  setSkuSearchQuery('')
                }}
              >
                Xuất kho
              </button>
            </div>

            <form className="admin-product-form stock-form" onSubmit={handleSubmit}>
              <span className="eyebrow">{mode === 'in' ? 'Phiếu nhập đích danh từng máy' : 'Phiếu xuất kho'}</span>
              <h3>{mode === 'in' ? 'Nhập kho & quét mã S/N' : 'Trừ tồn kho'}</h3>

              {mode === 'in' && form.purchaseRequestId > 0 && (
                <div style={{ padding: '10px 12px', borderRadius: '10px', background: '#eff6ff', border: '1px solid #bfdbfe', fontSize: '12px', color: '#1e40af', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                  <span>📋 Liên kết phiếu đề xuất <strong>{form.purchaseRequestCode}</strong></span>
                  <button
                    type="button"
                    onClick={() => setForm((c) => ({ ...c, purchaseRequestId: 0, purchaseRequestCode: '' }))}
                    style={{ border: 0, background: 'transparent', color: '#1e40af', fontWeight: 700, cursor: 'pointer', fontSize: '12px' }}
                  >
                    Bỏ gắn ×
                  </button>
                </div>
              )}

              <label>
                Kho
                <select
                  required
                  value={form.warehouseId}
                  onChange={(event) => setForm({ ...form, warehouseId: Number(event.target.value) })}
                >
                  <option value={0}>Chọn kho</option>
                  {warehouses.map((warehouse) => (
                    <option key={warehouse.warehouseId} value={warehouse.warehouseId}>
                      {warehouse.warehouseName}
                    </option>
                  ))}
                </select>
              </label>

              {mode === 'in' && (
                <label>
                  Nhà cung cấp (tùy chọn)
                  <select
                    value={form.supplierId}
                    onChange={(event) => setForm({ ...form, supplierId: Number(event.target.value) })}
                  >
                    <option value={0}>— Chọn nhà cung cấp —</option>
                    {suppliers.map((sup) => (
                      <option key={sup.supplierId} value={sup.supplierId}>
                        {sup.supplierName}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label>
                SKU sản phẩm
                <div className="sku-select-container" style={{ position: 'relative' }}>
                  <input
                    type="text"
                    required
                    placeholder="Tìm mã SKU hoặc tên sản phẩm..."
                    value={skuSearchQuery}
                    onFocus={() => setSkuDropdownOpen(true)}
                    onChange={(e) => {
                      setSkuSearchQuery(e.target.value)
                      setForm((current) => ({ ...current, skuId: 0 }))
                      setCostWarning('')
                      setSkuDropdownOpen(true)
                    }}
                    style={{ width: '100%', padding: '12px 14px', borderRadius: '14px', border: '1px solid var(--blue-100)', outline: 'none' }}
                  />
                  {skuDropdownOpen && (
                    <div
                      onMouseDown={(e) => e.preventDefault()}
                      style={{
                        position: 'absolute',
                        top: '100%',
                        left: 0,
                        right: 0,
                        zIndex: 100,
                        maxHeight: '220px',
                        overflowY: 'auto',
                        background: '#ffffff',
                        border: '1px solid #cbd5e1',
                        borderRadius: '12px',
                        boxShadow: '0 10px 25px rgba(0,0,0,0.08)',
                        marginTop: '4px',
                      }}
                    >
                      {filteredSkusForSelect.length === 0 ? (
                        <div style={{ padding: '10px 14px', color: '#64748b', fontSize: '13px' }}>Không tìm thấy SKU nào</div>
                      ) : (
                        filteredSkusForSelect.map((item) => (
                          <button
                            key={item.skuId}
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault()
                              selectSkuForForm(Number(item.skuId), `${item.skuCode} · ${item.productName}`)
                              setSkuDropdownOpen(false)
                            }}
                            style={{
                              width: '100%',
                              textAlign: 'left',
                              padding: '10px 14px',
                              border: 0,
                              background: Number(form.skuId) === Number(item.skuId) ? '#e0f2fe' : 'transparent',
                              cursor: 'pointer',
                              fontSize: '13px',
                              color: '#0f172a',
                              borderBottom: '1px solid #f1f5f9',
                            }}
                          >
                            <strong>{item.skuCode}</strong> · {item.productName}
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>
                {mode === 'in' && selectedStockableSku && (
                  <small style={{ color: '#0369a1', fontWeight: 600 }}>
                    Giá bán: {formatPrice(selectedStockableSku.sellingPrice)}
                    {selectedStockableSku.defaultModelYear ? ` · Đời mặc định: ${selectedStockableSku.defaultModelYear}` : ''}
                    {selectedStockableSku.lastUnitCost ? ` · Giá nhập gần nhất: ${formatPrice(selectedStockableSku.lastUnitCost)}` : ''}
                  </small>
                )}
              </label>

              {mode === 'in' ? (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: '10px', flexWrap: 'wrap' }}>
                    <label style={{ flex: '0 0 120px' }}>
                      Số lượng máy
                      <input
                        min={1}
                        max={50}
                        required
                        type="number"
                        value={form.quantity}
                        onChange={(event) => {
                          setForm({ ...form, quantity: event.target.value })
                          const parsed = Number(event.target.value)
                          if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 50) {
                            resizeStockInRows(parsed)
                          }
                        }}
                      />
                    </label>
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        onClick={applyFirstCostToAll}
                        disabled={!stockInItems[0]?.costPrice}
                        style={{
                          padding: '8px 10px',
                          borderRadius: '8px',
                          border: '1px solid #cbd5e1',
                          background: '#f8fafc',
                          color: '#0f172a',
                          fontSize: '11px',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        📋 Áp giá máy #1 cho tất cả
                      </button>
                      <button
                        type="button"
                        onClick={addSingleStockInRow}
                        style={{
                          padding: '8px 10px',
                          borderRadius: '8px',
                          border: '1px solid #0284c7',
                          background: '#f0f9ff',
                          color: '#0284c7',
                          fontSize: '11px',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        + Thêm 1 máy
                      </button>
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '340px', overflowY: 'auto', padding: '8px', background: '#f8fafc', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                    <div style={{ fontSize: '11px', fontWeight: 700, color: '#475569' }}>
                      Nhập tay mã Serial (S/N) thực tế & giá nhập riêng cho từng chiếc ({stockInItems.length} máy):
                    </div>
                    {stockInItems.map((row, idx) => (
                      <div
                        key={row.id}
                        style={{
                          background: '#ffffff',
                          border: '1px solid #e2e8f0',
                          borderRadius: '10px',
                          padding: '8px 10px',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '6px',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <strong style={{ fontSize: '12px', color: '#0f172a' }}>Máy #{idx + 1}</strong>
                          <div style={{ display: 'flex', gap: '6px' }}>
                            {idx > 0 && (
                              <button
                                type="button"
                                onClick={() => copyPrevCost(idx)}
                                style={{
                                  padding: '2px 8px',
                                  borderRadius: '6px',
                                  border: '1px solid #bae6fd',
                                  background: '#f0f9ff',
                                  color: '#0369a1',
                                  fontSize: '11px',
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                }}
                              >
                                ↩ Dùng giá nhập trước
                              </button>
                            )}
                            {stockInItems.length > 1 && (
                              <button
                                type="button"
                                onClick={() => removeStockInRow(idx)}
                                style={{
                                  padding: '2px 7px',
                                  borderRadius: '6px',
                                  border: '1px solid #fecaca',
                                  background: '#fef2f2',
                                  color: '#b91c1c',
                                  fontSize: '11px',
                                  cursor: 'pointer',
                                }}
                              >
                                ×
                              </button>
                            )}
                          </div>
                        </div>
                        <input
                          type="text"
                          required
                          placeholder={`Mã S/N trên tem máy #${idx + 1} (VD: SN-SS2025-001)`}
                          value={row.serialNumber}
                          onChange={(e) => updateStockInRow(idx, { serialNumber: e.target.value })}
                          style={{ padding: '7px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '12px', fontFamily: 'monospace' }}
                        />
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px', gap: '6px' }}>
                          <input
                            type="number"
                            min={1}
                            required
                            placeholder="Giá nhập (VNĐ)"
                            value={row.costPrice}
                            onChange={(e) => updateStockInRow(idx, { costPrice: e.target.value })}
                            style={{ padding: '7px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '12px' }}
                          />
                          <input
                            type="number"
                            min={2010}
                            max={2035}
                            placeholder="Đời (năm)"
                            value={row.modelYear}
                            onChange={(e) => updateStockInRow(idx, { modelYear: e.target.value })}
                            style={{ padding: '7px 8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '12px' }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>

                  <div style={{ padding: '10px 12px', borderRadius: '10px', background: '#f0fdf4', border: '1px solid #bbf7d0', fontSize: '12px', color: '#166534' }}>
                    <div>Tổng số lượng: <strong>{stockInSummary.count} máy</strong></div>
                    <div>Tổng trị giá nhập: <strong>{formatPrice(stockInSummary.total)}</strong> · TB: <strong>{formatPrice(Math.round(stockInSummary.avg))}</strong>/máy</div>
                  </div>
                </>
              ) : (
                <>
                  <label>
                    Số lượng xuất
                    <input
                      min={1}
                      required
                      type="number"
                      value={form.quantity}
                      onChange={(event) => setForm({ ...form, quantity: event.target.value })}
                    />
                  </label>
                  <label>
                    Lý do xuất
                    <select
                      value={form.reason}
                      onChange={(event) => setForm({ ...form, reason: event.target.value })}
                    >
                      <option value="Adjustment">Điều chỉnh kho</option>
                      <option value="Damage">Hàng hỏng</option>
                      <option value="Transfer">Chuyển kho</option>
                      <option value="Warranty">Xuất bảo hành</option>
                      <option value="ReturnHandling">Xử lý hàng trả</option>
                    </select>
                  </label>
                </>
              )}

              {mode === 'in' && costWarning && (
                <div className="stock-cost-warning" role="alert">
                  <strong>⚠ Giá nhập bất thường</strong>
                  <p>{costWarning} Giá này tác động trực tiếp đến giá vốn đích danh từng S/N và báo cáo lợi nhuận.</p>
                  <div>
                    <button disabled={saving} onClick={() => setCostWarning('')} type="button">Kiểm tra lại</button>
                    <button disabled={saving} onClick={() => void saveInventory(true)} type="button">
                      {saving ? 'Đang lưu...' : 'Tôi chắc chắn, tiếp tục'}
                    </button>
                  </div>
                </div>
              )}

              <label>
                Ghi chú
                <textarea
                  value={form.note}
                  onChange={(event) => setForm({ ...form, note: event.target.value })}
                />
              </label>

              <button disabled={saving}>{saving ? 'Đang lưu...' : mode === 'in' ? `Tạo phiếu nhập (${stockInItems.length} máy)` : 'Tạo phiếu xuất'}</button>
            </form>
          </aside>
        </section>
      )}

      {activeTab === 'purchase-requests' && (
        <section style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.6fr) minmax(300px, 1fr)', gap: '20px', alignItems: 'start' }}>
          <div className="admin-panel-card" style={{ margin: 0 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '14px' }}>
              <div>
                <span className="eyebrow">Danh sách đề xuất nhập hàng</span>
                <h3 style={{ margin: '2px 0 0', fontSize: '17px' }}>Phiếu đề xuất mua hàng ({filteredPurchaseRequests.length})</h3>
              </div>
              <select
                value={prStatusFilter}
                onChange={(e) => setPrStatusFilter(e.target.value)}
                style={{ padding: '7px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '12px' }}
              >
                <option value="All">Tất cả trạng thái</option>
                <option value="Pending">Chờ duyệt</option>
                <option value="Approved">Đã duyệt (Chờ nhập)</option>
                <option value="Completed">Đã nhập kho</option>
                <option value="Rejected">Từ chối</option>
              </select>
            </div>

            {filteredPurchaseRequests.length === 0 ? (
              <div className="status-card">Chưa có phiếu đề xuất nhập hàng nào.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {filteredPurchaseRequests.map((pr) => {
                  const badge = prStatusBadge(pr.status)
                  return (
                    <article
                      key={pr.purchaseRequestId}
                      style={{
                        border: '1px solid #e2e8f0',
                        borderRadius: '12px',
                        padding: '14px',
                        background: '#ffffff',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px', flexWrap: 'wrap' }}>
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <code style={{ fontWeight: 800, color: '#0284c7', fontSize: '12px' }}>{pr.requestCode}</code>
                            <span style={{ padding: '2px 9px', borderRadius: '999px', fontSize: '11px', fontWeight: 700, background: badge.bg, color: badge.color }}>
                              {badge.text}
                            </span>
                            <span style={{ fontSize: '11px', color: '#64748b' }}>
                              {new Date(pr.createdAt).toLocaleString('vi-VN')}
                            </span>
                          </div>
                          <strong style={{ display: 'block', marginTop: '6px', color: '#0f172a', fontSize: '14px' }}>
                            {pr.productName}
                          </strong>
                          <small style={{ color: '#475569', fontSize: '12px' }}>
                            SKU: <code>{pr.skuCode}</code> · Kho: {pr.warehouseName} · Đề xuất nhập: <strong>{pr.requestedQuantity} máy</strong> (tồn khả dụng hiện tại: {pr.currentAvailableQuantity})
                          </small>
                        </div>
                      </div>

                      <div style={{ marginTop: '8px', fontSize: '12px', color: '#334155', display: 'flex', flexDirection: 'column', gap: '3px' }}>
                        <div>• <strong>Lý do:</strong> {prReasonLabel(pr.reason)} · <strong>Người đề xuất:</strong> {pr.requestedByName}</div>
                        {pr.supplierName && <div>• <strong>Nhà cung cấp gợi ý:</strong> {pr.supplierName}</div>}
                        {pr.customerNote && <div>• <strong>Ghi chú / Nhu cầu khách:</strong> {pr.customerNote}</div>}
                        {pr.approvedByName && <div>• <strong>Người xử lý:</strong> {pr.approvedByName}</div>}
                        {pr.rejectedReason && <div style={{ color: '#b91c1c' }}>• <strong>Lý do từ chối:</strong> {pr.rejectedReason}</div>}
                        {pr.stockInReceiptCode && <div style={{ color: '#15803d' }}>• <strong>Phiếu nhập hoàn tất:</strong> {pr.stockInReceiptCode}</div>}
                      </div>

                      {canManageInventory(roles) && (pr.status === 'Pending' || pr.status === 'Approved') && (
                        <div style={{ marginTop: '10px', display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                          {pr.status === 'Pending' && (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleReviewPurchaseRequest(pr, 'Approved')}
                                style={{ padding: '6px 12px', borderRadius: '8px', border: 0, background: '#0284c7', color: '#fff', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}
                              >
                                ✓ Duyệt phiếu
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleReviewPurchaseRequest(pr, 'Rejected')}
                                style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid #fecaca', background: '#fef2f2', color: '#b91c1c', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}
                              >
                                × Từ chối
                              </button>
                            </>
                          )}
                          {pr.status === 'Approved' && (
                            <button
                              type="button"
                              onClick={() => startStockInFromPurchaseRequest(pr)}
                              style={{ padding: '6px 14px', borderRadius: '8px', border: 0, background: '#16a34a', color: '#fff', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}
                            >
                              📦 Nhập kho từ phiếu này →
                            </button>
                          )}
                        </div>
                      )}
                    </article>
                  )
                })}
              </div>
            )}
          </div>

          <aside className="admin-panel-card" style={{ margin: 0 }}>
            <span className="eyebrow">Lập phiếu mới</span>
            <h3 style={{ margin: '4px 0 12px', fontSize: '17px' }}>Tạo phiếu đề xuất nhập hàng</h3>
            <form onSubmit={handleCreatePurchaseRequest} className="admin-product-form" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <label>
                Kho nhận hàng
                <select
                  required
                  value={prForm.warehouseId}
                  onChange={(e) => setPrForm({ ...prForm, warehouseId: Number(e.target.value) })}
                >
                  <option value={0}>Chọn kho</option>
                  {warehouses.map((w) => (
                    <option key={w.warehouseId} value={w.warehouseId}>{w.warehouseName}</option>
                  ))}
                </select>
              </label>

              <label>
                Sản phẩm / SKU cần nhập
                <select
                  required
                  value={prForm.skuId}
                  onChange={(e) => setPrForm({ ...prForm, skuId: Number(e.target.value) })}
                >
                  <option value={0}>Chọn SKU sản phẩm</option>
                  {stockableSkus.map((sku) => (
                    <option key={sku.skuId} value={sku.skuId}>
                      {sku.skuCode} · {sku.productName}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                Nhà cung cấp đề xuất (tùy chọn)
                <select
                  value={prForm.supplierId}
                  onChange={(e) => setPrForm({ ...prForm, supplierId: Number(e.target.value) })}
                >
                  <option value={0}>— Để kho lựa chọn —</option>
                  {suppliers.map((sup) => (
                    <option key={sup.supplierId} value={sup.supplierId}>{sup.supplierName}</option>
                  ))}
                </select>
              </label>

              <label>
                Số lượng đề xuất nhập
                <input
                  type="number"
                  min={1}
                  max={500}
                  required
                  value={prForm.requestedQuantity}
                  onChange={(e) => setPrForm({ ...prForm, requestedQuantity: e.target.value })}
                />
              </label>

              <label>
                Lý do đề xuất
                <select
                  value={prForm.reason}
                  onChange={(e) => setPrForm({ ...prForm, reason: e.target.value as PurchaseRequestReason })}
                >
                  <option value="OutOfStock">Hết hàng trong kho</option>
                  <option value="LowStock">Tồn kho thấp dưới ngưỡng cảnh báo</option>
                  <option value="CustomerDemand">Khách hàng có nhu cầu đặt mua</option>
                  <option value="Restock">Bổ sung tồn kho định kỳ</option>
                </select>
              </label>

              <label>
                Ghi chú / Thông tin nhu cầu khách hàng
                <textarea
                  rows={3}
                  placeholder="VD: Khách anh Nam (0909...) cần mua 2 máy giao trong tuần..."
                  value={prForm.customerNote}
                  onChange={(e) => setPrForm({ ...prForm, customerNote: e.target.value })}
                />
              </label>

              <button type="submit" disabled={prSaving}>
                {prSaving ? 'Đang gửi phiếu...' : 'Gửi phiếu đề xuất nhập hàng'}
              </button>
            </form>
          </aside>
        </section>
      )}

      {showHistoryModal && (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setShowHistoryModal(false)}>
          <section
            aria-modal="true"
            className="admin-product-modal"
            style={{ maxWidth: '1000px', width: '95%', height: 'calc(100vh - 80px)', borderRadius: '24px' }}
            role="dialog"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="modal-head">
              <div>
                <span className="eyebrow">Lịch sử biến động</span>
                <h3>Nhật ký kho hàng</h3>
              </div>
              <button type="button" onClick={() => setShowHistoryModal(false)}>Đóng</button>
            </div>

            <div className="modal-scroll" style={{ display: 'flex', flexDirection: 'column', padding: '20px', gap: '16px', flex: 1, overflowY: 'auto' }}>
              <div style={{ overflowX: 'auto', flex: 1 }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px', textAlign: 'left' }}>
                  <thead>
                    <tr style={{ borderBottom: '2px solid #cbd5e1', color: '#475569', fontWeight: 800 }}>
                      <th style={{ padding: '12px 8px' }}>Mã GD</th>
                      <th style={{ padding: '12px 8px' }}>Sản phẩm</th>
                      <th style={{ padding: '12px 8px' }}>Kho</th>
                      <th style={{ padding: '12px 8px', textAlign: 'center' }}>Số lượng</th>
                      <th style={{ padding: '12px 8px', textAlign: 'right' }}>Đơn giá TB</th>
                      <th style={{ padding: '12px 8px' }}>Thời gian</th>
                      <th style={{ padding: '12px 8px' }}>Người tạo</th>
                      <th style={{ padding: '12px 8px', textAlign: 'center' }}>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {movements.length === 0 ? (
                      <tr>
                        <td colSpan={8} style={{ textAlign: 'center', padding: '30px', color: '#64748b' }}>Chưa có biến động kho.</td>
                      </tr>
                    ) : (
                      paginatedMovements.map((movement) => (
                        <tr
                          key={movement.stockMovementId}
                          style={{ borderBottom: '1px solid #e2e8f0', cursor: 'pointer' }}
                          onClick={() => setSelectedMovement(movement)}
                          className="table-row-hover"
                        >
                          <td style={{ padding: '12px 8px', fontWeight: 700, color: '#64748b' }}>#{movement.stockMovementId}</td>
                          <td style={{ padding: '12px 8px' }}>
                            <strong style={{ display: 'block', color: '#0f172a' }}>{movement.productName}</strong>
                            <small style={{ color: '#0ea5e9', fontWeight: 800 }}>SKU: {movement.skuCode}</small>
                          </td>
                          <td style={{ padding: '12px 8px', color: '#334155' }}>{movement.warehouseName}</td>
                          <td style={{ padding: '12px 8px', textAlign: 'center' }}>
                            <span className={movement.quantityChange > 0 ? 'stock-badge' : 'stock-badge danger'}>
                              {movement.quantityChange > 0 ? `+${movement.quantityChange}` : movement.quantityChange}
                            </span>
                          </td>
                          <td style={{ padding: '12px 8px', textAlign: 'right', fontWeight: 600 }}>
                            {movement.unitCost ? formatPrice(movement.unitCost) : '—'}
                          </td>
                          <td style={{ padding: '12px 8px', color: '#475569' }}>
                            {new Date(movement.createdAt).toLocaleString('vi-VN')}
                          </td>
                          <td style={{ padding: '12px 8px', color: '#475569' }}>{movement.createdBy || 'Hệ thống'}</td>
                          <td style={{ padding: '12px 8px', textAlign: 'center' }}>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                setSelectedMovement(movement)
                              }}
                              style={{ padding: '4px 8px', borderRadius: '6px', border: '1px solid #0ea5e9', color: '#0ea5e9', background: 'transparent', fontSize: '11px', cursor: 'pointer', fontWeight: 700 }}
                            >
                              Chi tiết
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {!loading && movements.length > 0 && (
                <div className="admin-pagination" style={{ display: 'flex', justifyContent: 'center', gap: '10px', alignItems: 'center', marginTop: 'auto', paddingTop: '10px', borderTop: '1px solid #e2e8f0' }}>
                  <button disabled={movementsPage <= 1} onClick={() => setMovementsPage((current) => current - 1)} style={{ padding: '6px 12px', borderRadius: '8px', cursor: 'pointer' }}>
                    Trang trước
                  </button>
                  <span style={{ fontSize: '13px', color: '#64748b', fontWeight: 800 }}>Trang {movementsPage} / {totalMovementPages} · {movements.length} bản ghi</span>
                  <button disabled={movementsPage >= totalMovementPages} onClick={() => setMovementsPage((current) => current + 1)} style={{ padding: '6px 12px', borderRadius: '8px', cursor: 'pointer' }}>
                    Trang sau
                  </button>
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {selectedMovement && (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setSelectedMovement(null)}>
          <section
            aria-modal="true"
            className="admin-product-modal"
            style={{ maxWidth: '560px', width: '90%', height: 'auto', borderRadius: '24px' }}
            role="dialog"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="modal-head">
              <div>
                <span className="eyebrow">Chi tiết lịch sử kho</span>
                <h3>Mã GD #{selectedMovement.stockMovementId}</h3>
              </div>
              <button type="button" onClick={() => setSelectedMovement(null)}>Đóng</button>
            </div>

            <div style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '14px', fontSize: '14px' }}>
              <div style={{ borderBottom: '1px solid #f1f5f9', paddingBottom: '10px' }}>
                <span style={{ color: '#64748b', fontSize: '12px' }}>Sản phẩm / SKU</span>
                <strong style={{ display: 'block', fontSize: '15px', color: '#0f172a', marginTop: '2px' }}>{selectedMovement.productName}</strong>
                <small style={{ color: '#0ea5e9', fontWeight: 800 }}>SKU: {selectedMovement.skuCode}</small>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div>
                  <span style={{ color: '#64748b', fontSize: '12px' }}>Kho hàng</span>
                  <strong style={{ display: 'block', color: '#0f172a', marginTop: '2px' }}>{selectedMovement.warehouseName}</strong>
                </div>
                <div>
                  <span style={{ color: '#64748b', fontSize: '12px' }}>Thời gian</span>
                  <strong style={{ display: 'block', color: '#0f172a', marginTop: '2px' }}>{new Date(selectedMovement.createdAt).toLocaleString('vi-VN')}</strong>
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', borderTop: '1px solid #f1f5f9', paddingTop: '10px' }}>
                <div>
                  <span style={{ color: '#64748b', fontSize: '12px' }}>Loại biến động</span>
                  <span className={selectedMovement.quantityChange > 0 ? 'stock-badge' : 'stock-badge danger'} style={{ display: 'inline-block', marginTop: '4px' }}>
                    {selectedMovement.quantityChange > 0 ? 'Nhập kho (+)' : 'Xuất kho (-)'}
                  </span>
                </div>
                <div>
                  <span style={{ color: '#64748b', fontSize: '12px' }}>Số lượng thay đổi</span>
                  <strong style={{ display: 'block', color: '#0f172a', fontSize: '16px', marginTop: '2px' }}>{Math.abs(selectedMovement.quantityChange)}</strong>
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', borderTop: '1px solid #f1f5f9', paddingTop: '10px' }}>
                <div>
                  <span style={{ color: '#64748b', fontSize: '12px' }}>Đơn giá TB</span>
                  <strong style={{ display: 'block', color: '#0f172a', marginTop: '2px' }}>{selectedMovement.unitCost ? formatPrice(selectedMovement.unitCost) : '—'}</strong>
                </div>
                <div>
                  <span style={{ color: '#64748b', fontSize: '12px' }}>Tổng trị giá</span>
                  <strong style={{ display: 'block', color: '#0ea5e9', fontSize: '15px', marginTop: '2px' }}>
                    {selectedMovement.unitCost ? formatPrice(selectedMovement.unitCost * Math.abs(selectedMovement.quantityChange)) : '—'}
                  </strong>
                </div>
              </div>
              {selectedMovement.adjustmentNote && (
                <div style={{ borderTop: '1px solid #f1f5f9', paddingTop: '10px' }}>
                  <span style={{ color: '#64748b', fontSize: '12px' }}>Ghi chú</span>
                  <p style={{ margin: '4px 0 0', color: '#475569', background: '#f8fafc', padding: '10px', borderRadius: '8px' }}>{selectedMovement.adjustmentNote}</p>
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      <p className="form-hint">
        Mỗi thiết bị nhập kho đều được định danh theo mã Serial (S/N) vật lý, đời sản phẩm và giá vốn nhập riêng để tính lãi/lỗ đích danh.
      </p>
    </>
  )
}
