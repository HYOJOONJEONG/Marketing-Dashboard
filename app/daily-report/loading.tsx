function Placeholder({ className }: { className: string }) {
  return <div className={`rounded bg-slate-200 ${className}`} />
}

export default function DailyReportLoading() {
  return (
    <div role="status" className="workspace-canvas h-dvh overflow-hidden bg-[#f6f8fc] p-4 text-slate-700">
      <span className="sr-only">업무 화면을 불러오는 중입니다.</span>
      <div aria-hidden="true" className="mx-auto flex h-full max-w-[1720px]">
        <div className="hidden w-[272px] shrink-0 space-y-7 border-r border-slate-200 bg-white px-5 py-6 lg:block">
          <Placeholder className="h-6 w-4/5" />
          <div className="flex items-center gap-3">
            <Placeholder className="size-10 rounded-full" />
            <Placeholder className="h-4 w-24" />
          </div>
          {[3, 7, 2].map(count => (
            <div key={count} className="space-y-6 border-t border-slate-100 pt-5">
              {Array.from({ length: count }, (_, index) => (
                <Placeholder key={index} className={index ? "ml-7 h-3 w-1/2" : "h-4 w-2/5"} />
              ))}
            </div>
          ))}
        </div>
        <div className="min-w-0 flex-1 space-y-3 py-3 sm:p-4 lg:p-5">
          <div className="relative flex h-16 items-center justify-between overflow-hidden rounded-lg border border-slate-200 bg-white px-4">
            <Placeholder className="h-5 w-1/3 max-w-40" />
            <Placeholder className="h-8 w-20" />
            <div className="workspace-progress absolute bottom-0 left-0 h-0.5 w-1/3 bg-blue-500" />
          </div>
          <div className="space-y-6 rounded-lg border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between">
              <Placeholder className="h-5 w-28" />
              <Placeholder className="h-4 w-16" />
            </div>
            <div className="flex flex-wrap gap-2">
              {Array.from({ length: 8 }, (_, index) => (
                <Placeholder key={index} className="h-9 w-20" />
              ))}
            </div>
            <div className="grid gap-4 xl:grid-cols-2">
              {[0, 1].map(column => (
                <div key={column} className="space-y-6 rounded-lg border border-slate-200 p-5">
                  <Placeholder className="h-4 w-1/4" />
                  {[80, 60, 75, 50, 60, 90, 70, 45].map((width, index) => (
                    <div key={index} className="h-3 rounded bg-slate-100" style={{ width: `${width}%` }} />
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
