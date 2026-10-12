import React from 'react'

export default function Skeleton({ className = '' }) {
  return (
    <div className={`animate-pulse bg-gradient-to-r from-[var(--bg-secondary)] via-[var(--bg-tertiary)] to-[var(--bg-secondary)] bg-[length:1000px_100%] rounded ${className}`}>
      <div className="h-full w-full animate-shimmer"></div>
    </div>
  )
}

export function BotCardSkeleton() {
  return (
    <div className="surface p-5 md:p-6">
      <div className="flex items-start justify-between mb-4">
        <div className="flex-1">
          <Skeleton className="h-3 w-20 mb-2" />
          <Skeleton className="h-5 w-32" />
        </div>
        <Skeleton className="h-6 w-16 rounded-full" />
      </div>
      
      <div className="grid grid-cols-2 gap-3 mb-4">
        <div className="p-3 rounded-lg bg-[var(--bg-secondary)]">
          <Skeleton className="h-3 w-12 mb-2" />
          <Skeleton className="h-5 w-20" />
        </div>
        <div className="p-3 rounded-lg bg-[var(--bg-secondary)]">
          <Skeleton className="h-3 w-16 mb-2" />
          <Skeleton className="h-5 w-8" />
        </div>
      </div>
      
      <div className="flex items-center justify-between pt-3 border-t border-[var(--border-light)]">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-3 w-16" />
      </div>
    </div>
  )
}

export function DashboardSkeleton() {
  return (
    <div className="flex-1 container-responsive py-8 md:py-12">
      <div className="mb-8 md:mb-12">
        <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4 mb-6">
          <div>
            <Skeleton className="h-10 w-48 mb-2" />
            <Skeleton className="h-5 w-64" />
          </div>
          <div className="flex gap-2">
            <Skeleton className="h-10 w-20 rounded-lg" />
            <Skeleton className="h-10 w-24 rounded-lg" />
            <Skeleton className="h-10 w-20 rounded-lg" />
          </div>
        </div>
        <Skeleton className="h-12 w-full rounded-xl" />
      </div>
      
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 md:gap-6">
        {[...Array(6)].map((_, i) => (
          <BotCardSkeleton key={i} />
        ))}
      </div>
    </div>
  )
}
