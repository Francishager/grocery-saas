export function sortAlphabetically<T>(items: readonly T[], getLabel: (item: T) => string | null | undefined): T[] {
  return [...items].sort((left, right) =>
    String(getLabel(left) || '').localeCompare(String(getLabel(right) || ''), undefined, {
      sensitivity: 'base',
      numeric: true,
    })
  )
}
