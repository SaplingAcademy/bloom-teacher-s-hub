import type { ReactNode } from "react";
import { Search, SlidersHorizontal, type LucideIcon } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useLanguage } from "@/hooks/use-language";
import { fmt } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export type StudentsToolbarCategory<T extends string> = {
  id: T;
  label: string;
  count: number;
  icon: LucideIcon;
};

export type StudentsToolbarFilterField = {
  id: string;
  label: string;
  /** The existing control (e.g. the page's Select), rendered unchanged inside the popover. */
  control: ReactNode;
};

type Props<T extends string> = {
  search: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder: string;
  categories: StudentsToolbarCategory<T>[];
  activeCategory: T;
  onCategoryChange: (id: T) => void;
  filterFields: StudentsToolbarFilterField[];
  /** Number of filter/sort values that differ from their defaults (drives the indicator). */
  activeFilterCount: number;
  onClearFilters: () => void;
};

/**
 * Presentation-only toolbar for /students: search, category selector and a single "Filtros"
 * popover. All state, filtering and sorting stay in the page; this only lays the controls out.
 */
export function StudentsToolbar<T extends string>({
  search,
  onSearchChange,
  searchPlaceholder,
  categories,
  activeCategory,
  onCategoryChange,
  filterFields,
  activeFilterCount,
  onClearFilters,
}: Props<T>) {
  const { t } = useLanguage();
  const hasActive = activeFilterCount > 0;

  return (
    <div className="flex flex-wrap items-center gap-2 lg:flex-nowrap">
      {/* Search: grows on small screens, capped on desktop so the categories keep their room. */}
      <div className="relative order-1 min-w-0 flex-1 lg:max-w-xs">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          type="search"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={searchPlaceholder}
          aria-label={searchPlaceholder}
          className="h-9 rounded-xl bg-card pl-9"
        />
      </div>

      {/* Categories: own row below search on mobile/tablet (2×2 on phones), never scrolling the page. */}
      <div className="order-3 w-full min-w-0 lg:order-2 lg:w-auto">
        <div
          role="tablist"
          aria-label={t("studentsToolbar.categories")}
          className="grid max-w-full grid-cols-2 gap-1 rounded-xl sm:flex sm:w-fit sm:items-center sm:overflow-x-auto bg-secondary/50 p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {categories.map((category) => {
            const selected = category.id === activeCategory;
            const Icon = category.icon;
            return (
              <button
                key={category.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => onCategoryChange(category.id)}
                className={cn(
                  "inline-flex h-7 min-w-0 shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm",
                  selected
                    ? "bg-card text-foreground shadow-[var(--shadow-sm)]"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon
                  className={cn("h-3.5 w-3.5", selected ? "text-primary" : "")}
                  aria-hidden="true"
                />
                <span>{category.label}</span>
                <span
                  className={cn(
                    "tabular-nums",
                    selected ? "text-muted-foreground" : "text-muted-foreground/70",
                  )}
                >
                  {category.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Filters */}
      <div className="order-2 shrink-0 lg:order-3 lg:ml-auto">
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={
                hasActive
                  ? `${t("studentsToolbar.filters")} (${fmt(t("studentsToolbar.filtersActive"), activeFilterCount)})`
                  : t("studentsToolbar.filters")
              }
              className={cn(
                "inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border px-3 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                hasActive
                  ? "border-primary/40 bg-primary/5 text-foreground"
                  : "border-border bg-card text-foreground/80 hover:bg-secondary hover:text-foreground",
              )}
            >
              <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
              <span>{t("studentsToolbar.filters")}</span>
              {hasActive && (
                <span
                  data-testid="students-filters-indicator"
                  className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[0.6875rem] font-bold tabular-nums text-primary-foreground"
                >
                  {activeFilterCount}
                </span>
              )}
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            collisionPadding={16}
            className="w-[min(20rem,calc(100vw-2rem))] rounded-xl p-4"
          >
            <div className="space-y-3">
              {filterFields.map((field) => (
                <div key={field.id} className="space-y-1.5">
                  <p className="text-xs font-semibold text-muted-foreground">{field.label}</p>
                  {field.control}
                </div>
              ))}
            </div>
            <div className="mt-4 flex justify-end border-t border-border/60 pt-3">
              <button
                type="button"
                onClick={onClearFilters}
                disabled={!hasActive}
                className="cursor-pointer rounded-lg px-2 py-1 text-sm font-semibold text-primary hover:bg-secondary disabled:cursor-not-allowed disabled:text-muted-foreground/60 disabled:hover:bg-transparent"
              >
                {t("studentsToolbar.clear")}
              </button>
            </div>
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
}
