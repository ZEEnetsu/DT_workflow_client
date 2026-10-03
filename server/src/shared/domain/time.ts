export const addMinutes = (date: Date, minutes: number) => new Date(date.getTime() + minutes * 60_000)
export const addHours = (date: Date, hours: number) => addMinutes(date, hours * 60)
