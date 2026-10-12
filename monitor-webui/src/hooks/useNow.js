import { useEffect, useState } from 'react'

/**
 * 返回周期性推进的当前时间戳（毫秒），用于渲染价格/数据的“年龄”。
 * 由定时器驱动更新，避免在渲染期间直接调用 Date.now()。
 */
export function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(timer)
  }, [intervalMs])

  return now
}

export default useNow