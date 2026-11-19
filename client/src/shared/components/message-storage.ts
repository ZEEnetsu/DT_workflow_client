const PREFIX = 'denso-message:'

export const messageKey = (userId: string, scope: string) => `${PREFIX}${userId}:${scope}`

export function clearMessagesForUser(userId: string) {
  try {
    for (let index = sessionStorage.length - 1; index >= 0; index--) {
      const key = sessionStorage.key(index)
      if (key?.startsWith(`${PREFIX}${userId}:`)) sessionStorage.removeItem(key)
    }
  } catch { /* Tab storage is optional. */ }
}
