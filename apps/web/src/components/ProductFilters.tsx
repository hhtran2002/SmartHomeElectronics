import type { Brand, Category, FilterableCategoryAttribute, ProductFilters as Filters } from '../types'

type Props = {
  brands: Brand[]
  categories: Category[]
  filterableAttributes?: FilterableCategoryAttribute[]
  filters: Filters
  onChange: (filters: Filters) => void
  onReset: () => void
}

export function ProductFilters({
  brands,
  categories,
  filterableAttributes = [],
  filters,
  onChange,
  onReset,
}: Props) {
  const update = (patch: Partial<Filters>) => onChange({ ...filters, ...patch, page: 1 })
  const currentAttrs = filters.attributes ?? {}

  function updateAttribute(attributeId: number, value: string) {
    const next = { ...currentAttrs }
    if (!value) delete next[String(attributeId)]
    else next[String(attributeId)] = value
    update({ attributes: next })
  }

  return (
    <aside className="filters-card catalog-filters">
      <div className="filter-header">
        <h3>Lọc sản phẩm</h3>
        <button onClick={onReset}>Xóa lọc</button>
      </div>

      <label>
        Danh mục
        <select
          value={filters.category}
          onChange={(event) => update({ category: event.target.value, attributes: {} })}
        >
          <option value="">Tất cả danh mục</option>
          {categories.map((category) => (
            <option key={category.id} value={category.slug}>
              {category.name} ({category.productCount})
            </option>
          ))}
        </select>
      </label>

      <label>
        Thương hiệu
        <select value={filters.brand} onChange={(event) => update({ brand: event.target.value })}>
          <option value="">Tất cả thương hiệu</option>
          {brands.map((brand) => (
            <option key={brand.id} value={brand.name}>
              {brand.name} ({brand.productCount})
            </option>
          ))}
        </select>
      </label>

      <div className="price-row">
        <label>
          Giá từ
          <input
            inputMode="numeric"
            value={filters.minPrice}
            onChange={(event) => update({ minPrice: event.target.value })}
            placeholder="1.000.000"
          />
        </label>
        <label>
          Giá đến
          <input
            inputMode="numeric"
            value={filters.maxPrice}
            onChange={(event) => update({ maxPrice: event.target.value })}
            placeholder="20.000.000"
          />
        </label>
      </div>

      {filters.category && filterableAttributes.length > 0 && (
        <div style={{ marginTop: '14px', paddingTop: '14px', borderTop: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <strong style={{ fontSize: '12px', textTransform: 'uppercase', letterSpacing: '0.05em', color: '#475569' }}>
            Thông số kỹ thuật
          </strong>
          {filterableAttributes.map((attr) => {
            const val = currentAttrs[String(attr.attributeId)] ?? ''
            return (
              <label key={attr.attributeId}>
                {attr.attributeName}{attr.unit ? ` (${attr.unit})` : ''}
                <select
                  value={val}
                  onChange={(event) => updateAttribute(attr.attributeId, event.target.value)}
                >
                  <option value="">Tất cả</option>
                  {attr.dataType === 'Boolean' ? (
                    <>
                      {attr.options.includes('true') && <option value="true">Có</option>}
                      {attr.options.includes('false') && <option value="false">Không</option>}
                    </>
                  ) : (
                    attr.options.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}{attr.unit ? ` ${attr.unit}` : ''}
                      </option>
                    ))
                  )}
                </select>
              </label>
            )
          })}
        </div>
      )}
    </aside>
  )
}
