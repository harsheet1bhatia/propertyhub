// Keeps only ONE unit type (e.g. 1RK) of a multi-type property, so copy / share / client link
// carry only that type's rent. unitType 'All' / empty = keep everything.
export function withUnit(p, unitType) {
  if (!p || !unitType || unitType === 'All') return p
  const all = p.units && p.units.length ? p.units : [{ type: p.type, rent: p.rent }]
  const units = all.filter(u => u.type === unitType)
  if (!units.length) return p
  return { ...p, units, type: units.map(u => u.type).join(' + '), rent: Math.min(...units.map(u => Number(u.rent) || 0)) }
}
