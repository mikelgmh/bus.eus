<template>
  <div>
    <div class="bg-white border border-slate-100 rounded-[20px] overflow-visible shadow-2xs transition-all duration-300 relative z-10">
      <!-- Card Header -->
      <div class="px-8 py-6 border-b border-slate-100 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <slot name="header-title">
            <h3 v-if="title" class="text-xl font-bold text-slate-900">{{ title }}</h3>
          </slot>
          <p v-if="description" class="text-sm text-slate-500 mt-1">{{ description }}</p>
        </div>
        <div class="flex gap-2">
          <slot name="header-actions"></slot>
        </div>
      </div>

      <!-- Toolbar -->
      <div class="px-6 py-4 border-b border-slate-100 flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-white sticky left-0 z-20">
        <div class="flex items-center gap-2 w-full md:w-auto">
            <!-- Search Input -->
             <div class="relative w-full md:w-auto">
                <FormField
                  label="Search"
                  hideLabel
                  v-model="searchValue"
                  :placeholder="searchPlaceholder"
                  :type="'text'"
                  :iconStart="Search"
                  inputHeight="h-10"
                  textSize="text-sm"
                  inputClass="md:w-64"
                />
             </div>
             
             <!-- Refresh Button -->
             <button @click="loadData" class="p-2 text-slate-400 hover:text-teal-600 hover:bg-slate-50 rounded-lg transition-colors shrink-0 cursor-pointer" :title="t('common.table.reload')">
                <RotateCcw :size="16" :class="{ 'animate-spin': isLoading || isDebouncing }" />
             </button>
        </div>
        <div class="flex items-center gap-3 w-full md:w-auto overflow-x-auto pb-1 md:pb-0">
          <button 
            v-if="filterableColumns.length > 0"
            type="button" 
            @click="isFilterRowOpen = !isFilterRowOpen"
            :class="`flex cursor-pointer items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${isFilterRowOpen || filters.length > 0 ? 'text-teal-700 bg-teal-50' : 'text-slate-600 hover:bg-slate-100'}`"
          >
            <FilterIcon :size="16" />
            <span>{{ t('common.table.filter') }}</span>
            <span v-if="filters.length > 0" class="bg-teal-600 text-white text-[10px] px-1.5 py-0.5 rounded-full font-bold">{{ filters.length }}</span>
          </button>

          <!-- Select All Button -->
          <button 
            v-if="selectable && isSelectionMode"
            type="button" 
            @click="handleSelectAllMatching"
            :disabled="isSelectingAll"
            class="flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap text-slate-600 hover:bg-slate-100 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <span v-if="isSelectingAll"><Loader2 :size="16" class="animate-spin" /></span>
            <span v-else>{{ t('common.table.selectAll') }}</span>
          </button>

          <!-- Select Mode Button -->
          <button 
            v-if="selectable"
            type="button" 
            @click="toggleSelectionMode"
            :class="`flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${isSelectionMode ? 'text-blue-700 bg-blue-50 ring-1 ring-blue-200' : 'text-slate-600 hover:bg-slate-100'}`"
          >
            <MousePointer2 :size="16" />
            <span>{{ t('common.table.select') }}</span>
            <span v-if="hasSelected" class="bg-blue-600 text-white text-[10px] px-1.5 py-0.5 rounded-full font-bold">{{ selectedItems.length }}</span>
          </button>

          <div v-if="selectable" class="h-6 w-px bg-slate-200 mx-2"></div>

          <!-- Bulk Action Buttons -->
          <template v-if="selectable && hasSelected">
            <div class="flex items-center gap-2 animate-in slide-in-from-right-4 fade-in duration-200">
              <button 
                v-for="action in effectiveBulkActions" 
                :key="action.id"
                @click="handleBulkAction(action.id)"
                :class="getBulkActionButtonClass(action)"
              >
                <component :is="action.icon" :size="16" v-if="action.icon" />
                <span>{{ action.label }} ({{ selectedItems.length }})</span>
              </button>
            </div>
          </template>
          <template v-else>
            <slot name="toolbar-actions"></slot>
          </template>
        </div>
      </div>

      <!-- Filter Row (Collapsible) -->
      <div v-if="(isFilterRowOpen || filters.length > 0) && filterableColumns.length > 0" class="px-6 py-3 border-b border-slate-200 bg-slate-50/50 flex flex-wrap items-center gap-3 animate-in slide-in-from-top-2 duration-200 relative">
        <div class="text-xs text-slate-400 font-medium uppercase tracking-wider mr-2 hidden lg:block">{{ t('common.table.activeFilters') }}</div>
        
        <!-- Active Filters List -->
        <div v-for="filter in filters" :key="filter.id" class="relative group">
          <div 
            :class="`flex items-center bg-white border rounded-full px-1 pl-3 py-1 shadow-sm transition-all cursor-pointer ${editingFilterId === filter.id ? 'border-teal-500 ring-2 ring-teal-500/20' : 'border-slate-200 hover:bg-slate-50 hover:border-slate-300'}`"
            @click="editingFilterId = (editingFilterId === filter.id ? null : filter.id)"
          >
            <div class="text-sm flex items-center gap-2 mr-2">
              <span class="font-medium text-slate-500">{{ getColumnLabel(filter.column) }}</span>
              <span v-if="getColumnDef(filter.column)?.type !== 'Select' && getColumnDef(filter.column)?.type !== 'Status' && getColumnDef(filter.column)?.type !== 'Checkbox' && getColumnDef(filter.column)?.type !== 'MultiSelect'" class="text-slate-400 text-xs">{{ getOperatorLabel(filter.operator) }}</span>
              
              <!-- Styled Badge for Select/Status/Checkbox -->
              <span 
                v-else-if="getColumnDef(filter.column)?.type === 'Select' || getColumnDef(filter.column)?.type === 'Status' || getColumnDef(filter.column)?.type === 'Checkbox'"
                :class="`px-2 py-0.5 rounded-full text-xs font-bold border ${getBadgeClass(getColumnDef(filter.column)!, filter.value)}`"
              >
                {{ getBadgeLabel(getColumnDef(filter.column)!, filter.value) }}
              </span>

              <!-- MultiSelect: show count -->
              <span v-else-if="getColumnDef(filter.column)?.type === 'MultiSelect'" class="inline-flex gap-1 flex-wrap">
                <span v-for="v in parseMultiValue(filter)" :key="v" :class="`px-2 py-0.5 rounded-full text-xs font-bold border ${getBadgeClass(getColumnDef(filter.column)!, v)}`">
                  {{ getBadgeLabel(getColumnDef(filter.column)!, v) }}
                </span>
              </span>

              <!-- Standard Value for others -->
              <span v-else class="font-bold text-slate-800 bg-slate-100 px-2 py-0.5 rounded text-xs min-w-[20px]">{{ filter.value || "..." }}</span>
            </div>
            <button 
              @click.stop="handleRemoveFilter(filter.id)"
              class="p-1 rounded-full text-slate-400 hover:bg-slate-200 hover:text-slate-600 transition-colors"
            >
              <X :size="14" />
            </button>
          </div>
          <!-- Filter Popover -->
          <template v-if="editingFilterId === filter.id">
            <div class="fixed inset-0 z-20" @click="editingFilterId = null"></div>
            <div class="absolute top-full mt-2 bg-white border border-slate-200 rounded-lg shadow-lg p-4 z-30 min-w-[300px]">
            <div class="space-y-3">
              <div>
                <FormSelect
                  :label="t('common.table.column')"
                  v-model="filter.column"
                  :options="filterableColumns.map(col => ({ value: col.key, label: col.label }))"
                  inputHeight="h-10"
                  textSize="text-sm"
                  labelWeight="font-medium"
                />
              </div>

              <template v-if="getColumnDef(filter.column)?.type === 'Select' || getColumnDef(filter.column)?.type === 'Status' || getColumnDef(filter.column)?.type === 'Checkbox' || getColumnDef(filter.column)?.type === 'MultiSelect'">
                  <div v-if="getColumnDef(filter.column)?.type === 'MultiSelect'" class="space-y-2">
                      <label class="text-[10px] uppercase font-bold text-slate-400 block">{{ t('common.table.selectValue') }}</label>
                      <div class="flex flex-col gap-1 max-h-[250px] overflow-y-auto scrollbar-thin">
                          <div v-for="opt in getOptionsForColumn(getColumnDef(filter.column))" :key="String(opt.value)" class="flex items-center gap-2 px-2 py-1.5 rounded-md border mb-1 hover:bg-slate-50">
                              <input type="checkbox" :checked="isMultiSelected(filter, opt.value)" @change="toggleMultiSelect(filter, opt.value)" class="w-4 h-4 rounded border-slate-300 text-teal-600 focus:ring-teal-500 cursor-pointer accent-teal-600 shrink-0" />
                              <span v-if="isMultiSelected(filter, opt.value)" class="text-xs font-bold text-teal-600 w-5 text-center shrink-0">{{ getMultiPriority(filter, opt.value) }}</span>
                              <span v-else class="w-5 shrink-0"></span>
                              <span :class="`px-2 py-0.5 rounded-full text-xs font-bold border ${opt.class || 'bg-slate-100 text-slate-600 border-slate-200'}`">
                                  {{ opt.label || opt.value }}
                              </span>
                          </div>
                      </div>
                  </div>
                  <div v-else class="space-y-2">
                      <label class="text-[10px] uppercase font-bold text-slate-400 block">{{ t('common.table.selectValue') }}</label>
                      <div class="flex flex-col gap-1 max-h-[200px] overflow-y-auto scrollbar-thin">
                          <template v-for="opt in getOptionsForColumn(getColumnDef(filter.column))" :key="String(opt.value)">
                              <button 
                                  @click="filter.value = opt.value"
                                  class="flex items-center justify-between px-3 py-2 rounded-md text-sm transition-colors w-full text-left border mb-1"
                                  :class="String(filter.value) === String(opt.value) ? 'bg-slate-50 border-slate-200' : 'border-transparent hover:bg-slate-50'"
                              >
                                  <span :class="`px-2 py-0.5 rounded-full text-xs font-bold border ${opt.class || 'bg-slate-100 text-slate-600 border-slate-200'}`">
                                      {{ opt.label || opt.value }}
                                  </span>
                                  <Check v-if="String(filter.value) === String(opt.value)" :size="14" class="text-teal-600"/>
                              </button>
                          </template>
                      </div>
                  </div>
              </template>

              <template v-else>
                <div>
                    <FormSelect
                        :label="t('common.table.operator')"
                        v-model="filter.operator"
                        :options="getOperators(filter.column).map(op => ({ value: op.operatorKey, label: op.label }))"
                        inputHeight="h-10"
                        textSize="text-sm"
                        labelWeight="font-medium"
                    />
                </div>
                <div>
                    <template v-if="getColumnDef(filter.column)?.type === 'DateTime'">
                        <div class="flex gap-2">
                            <input
                                type="date"
                                :value="getDatePart(filter.value)"
                                @change="setDateTimePart(filter, ($event.target as HTMLInputElement).value, getTimePart(filter.value))"
                                class="flex-1 min-w-0 px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500"
                            />
                            <input
                                type="time"
                                :value="getTimePart(filter.value)"
                                @change="setDateTimePart(filter, getDatePart(filter.value), ($event.target as HTMLInputElement).value)"
                                class="w-28 shrink-0 px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500"
                            />
                        </div>
                    </template>
                    <template v-else>
                        <FormField
                            :label="t('common.table.value')"
                            v-model="filter.value"
                            :type="getColumnDef(filter.column)?.type === 'Number' ? 'number' : getColumnDef(filter.column)?.type === 'Date' ? 'date' : 'text'"
                            :placeholder="t('common.table.valuePlaceholder')"
                            inputHeight="h-10"
                            textSize="text-sm"
                            labelWeight="font-medium"
                        />
                    </template>
                </div>
              </template>
            </div>
            <!-- Arrow -->
            <div class="absolute -top-2 left-6 w-4 h-4 bg-white border-t border-l border-slate-200 transform rotate-45"></div>
            </div>
          </template>
        </div>

        <div class="relative">
             <button 
               @click="isAddFilterMenuOpen = !isAddFilterMenuOpen"
               class="flex cursor-pointer items-center gap-1.5 px-3 py-1.5 rounded-full text-sm transition-colors whitespace-nowrap"
               :class="isAddFilterMenuOpen ? 'bg-teal-100 text-teal-800' : 'text-slate-500 hover:bg-slate-200 hover:text-slate-700'"
             >
               <Plus :size="14" />
               <span>{{ t('common.table.addFilter') }}</span>
             </button>
             
             <div v-if="isAddFilterMenuOpen" class="absolute top-full left-0 mt-2 w-48 bg-white rounded-xl shadow-xl border border-slate-200 py-1 z-50 animate-in fade-in zoom-in-95 duration-100">
                 <div class="fixed inset-0 z-[-1]" @click="isAddFilterMenuOpen = false"></div>
                 <div class="px-3 py-2 text-[10px] font-bold text-slate-400 uppercase tracking-wider border-b border-slate-50 mb-1">{{ t('common.table.filterByColumn') }}</div>
                 <button
                     v-for="col in filterableColumns"
                     :key="col.key"
                     @click="handleAddFilter(col.key)"
                     class="w-full cursor-pointer text-left px-4 py-2 text-sm text-slate-700 hover:bg-slate-50 hover:text-teal-600 transition-colors flex items-center justify-between group"
                 >
                     <span>{{ col.label }}</span>
                     <FilterIcon v-if="col.type === 'Select' || col.type === 'Status'" :size="14" class="opacity-0 group-hover:opacity-50"/>
                     <Hash v-else-if="col.type === 'Number'" :size="14" class="opacity-0 group-hover:opacity-50"/>
                     <Calendar v-else-if="col.type === 'Date' || col.type === 'DateTime'" :size="14" class="opacity-0 group-hover:opacity-50"/>
                     <component :is="Type" v-else :size="14" class="opacity-0 group-hover:opacity-50"/>
                 </button>
             </div>
        </div>

        <div v-if="filters.length > 0" class="ml-auto flex items-center gap-2 pl-4 border-l border-slate-200">
          <button @click="handleClearFilters" class="text-xs text-slate-500 hover:text-red-600 transition-colors font-medium cursor-pointer">{{ t('common.table.reset') }}</button>
        </div>
      </div>

      <!-- Table Container -->
      <div class="relative">
      <!-- Right scroll glow -->
      <div
        class="absolute right-0 top-0 bottom-0 w-16 pointer-events-none z-20 transition-all duration-300"
        :style="{ opacity: showTableRightGlow ? 1 : 0, background: 'linear-gradient(to right, transparent, white 100%)' }"
      />
      <div class="md:hidden text-xs text-slate-500 text-center py-2 bg-slate-50 border-b border-slate-200">
        {{ t('common.table.scrollHint') }}
      </div>
      <div ref="tableContainerRef" class="overflow-x-auto scrollbar-thin scrollbar-thumb-slate-300 scrollbar-track-slate-100 relative transition-all duration-300" :style="{ minHeight: minHeight }" @scroll="updateTableGlow">

        <table class="w-full text-left text-sm min-w-[800px]">
          <thead class="bg-slate-50 border-b border-slate-100 font-bold text-slate-500 text-[10px] uppercase tracking-widest sticky top-0 z-10">
            <tr>
              <!-- CHECKBOX HEADER COLUMN -->
              <th v-if="selectable && isSelectionMode" class="px-6 py-4 w-12 bg-slate-50">
                <input 
                  type="checkbox" 
                  class="w-4 h-4 rounded border-slate-300 text-teal-600 focus:ring-teal-500 cursor-pointer accent-teal-600"
                  :checked="items.length > 0 && selectedItems.length === items.length"
                  @change="handleSelectAll"
                />
              </th>
                <th v-for="col in visibleColumns" :key="col.key" class="px-6 py-4" :class="`text-${col.align || 'left'}`">
                  {{ col.label }}
              </th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            <template v-if="(isLoading || isDebouncing) && showSkeleton">
              <!-- SKELETON LOADERS -->
              <tr v-for="i in pageSize" :key="i" class="animate-pulse">
                <td v-if="selectable && isSelectionMode" class="px-6 py-4">
                  <div class="w-4 h-4 bg-slate-100 rounded"></div>
                </td>
                <td v-for="col in visibleColumns" :key="col.key" class="px-6 py-4">
                    <div v-if="col.type === 'User'" class="flex items-center gap-3"><div class="w-8 h-8 bg-slate-100 rounded-full"></div><div class="space-y-2"><div class="h-3 bg-slate-100 rounded w-24"></div><div class="h-2 bg-slate-100 rounded w-32"></div></div></div>
                    <div v-else-if="col.type === 'Actions'" class="flex justify-center gap-2"><div class="w-8 h-8 bg-slate-100 rounded"></div><div class="w-8 h-8 bg-slate-100 rounded"></div></div>
                    <div v-else class="h-3 bg-slate-100 rounded w-full"></div>
                </td>
              </tr>
            </template>
            <template v-else-if="!isLoading && items.length === 0">
              <!-- EMPTY STATE -->
              <tr>
                <td :colspan="visibleColumns.length + (selectable && isSelectionMode ? 1 : 0)">
                  <div class="flex flex-col items-center justify-center py-24 text-center">
                    <div class="w-20 h-20 bg-slate-50 rounded-full flex items-center justify-center mb-6 border border-slate-100">
                      <Search class="text-slate-300" :size="32"/>
                    </div>
                    <h3 class="text-lg font-bold text-slate-800 mb-2">{{ t('common.table.noResults.title') }}</h3>
                    <p class="text-slate-500 max-w-xs mx-auto text-sm mb-6 leading-relaxed">{{ t('common.table.noResults.description') }}</p>
                    <button @click="handleClearFilters" class="flex cursor-pointer items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap text-teal-700 bg-teal-50">
                      <RotateCcw :size="14"/>
                      {{ t('common.table.noResults.clear') }}
                    </button>
                  </div>
                </td>
              </tr>
            </template>
            <template v-else>
              <!-- DATA ROWS -->
              <tr 
                v-for="item in items" 
                :key="getKey(item)" 
                class="transition-colors cursor-pointer group"
                :class="[
                  { 'opacity-50 pointer-events-none': (isLoading || isDebouncing) && !showSkeleton },
                  selectable && isSelectionMode && selectedItems.includes(getKey(item)) 
                    ? 'bg-blue-50/50 hover:bg-blue-50' 
                    : 'hover:bg-slate-50'
                ]"
                @click="selectable && isSelectionMode ? handleSelectRow(getKey(item)) : null"
              >
                <!-- CHECKBOX ROW COLUMN -->
                <td v-if="selectable && isSelectionMode" class="px-6 py-3" @click.stop>
                  <input 
                    type="checkbox" 
                    class="w-4 h-4 rounded border-slate-300 text-teal-600 focus:ring-teal-500 cursor-pointer accent-teal-600"
                    :checked="selectedItems.includes(getKey(item))"
                    @change="handleSelectRow(getKey(item))"
                  />
                </td>
                <td v-for="col in visibleColumns" :key="col.key" class="px-6 py-3" :class="`text-${col.align || 'left'}`">
                    
                    <!-- Async Loading State -->
                    <div v-if="col.async && getNestedValue(item, col.key) === undefined" class="flex items-center justify-start opacity-50">
                        <Loader2 class="animate-spin text-slate-400" :size="16" />
                    </div>

                    <!-- Type: User -->
                    <div v-else-if="col.type === 'User'" class="flex items-center gap-3">
                        <div class="w-8 h-8 rounded-full bg-slate-200 flex items-center justify-center font-bold text-xs text-slate-600 group-hover:bg-white group-hover:shadow-sm border border-transparent group-hover:border-slate-200 transition-all uppercase">
                           {{ getNestedValue(item, col.key)?.charAt(0) || '?' }}
                        </div>
                        <div>
                          <p class="font-bold text-slate-900">{{ getNestedValue(item, col.key) }}</p>
                          <p v-if="col.subKey" class="text-xs text-slate-500">{{ getNestedValue(item, col.subKey) }}</p>
                        </div>
                    </div>

                    <!-- Type: Select / Status / MultiSelect / Chip -->
                    <span v-else-if="col.type === 'Select' || col.type === 'Status' || col.type === 'MultiSelect'">
                        <slot :name="`cell-${col.key}`" :item="item" :value="getNestedValue(item, col.key)">
                            <span :class="`px-2 py-1 rounded-full text-xs font-bold border ${getBadgeClass(col, getNestedValue(item, col.key))}`">
                                {{ getBadgeLabel(col, getNestedValue(item, col.key)) }}
                            </span>
                        </slot>
                    </span>
                    
                    <!-- Type: Checkbox / Boolean -->
                    <span v-else-if="col.type === 'Checkbox'" 
                        :class="`px-2 py-1 rounded-full text-xs font-bold border ${getBadgeClass(col, getNestedValue(item, col.key))}`">
                        {{ getBadgeLabel(col, getNestedValue(item, col.key)) }}
                    </span>

                    <!-- Type: Date -->
                    <span v-else-if="col.type === 'Date'" class="text-slate-500 text-xs font-mono">
                        {{ formatDate(getNestedValue(item, col.key)) }}
                    </span>

                    <!-- Type: DateTime -->
                    <div v-else-if="col.type === 'DateTime'">
                        <slot :name="`cell-${col.key}`" :item="item" :value="getNestedValue(item, col.key)">
                            <span class="text-slate-500 text-xs font-mono">{{ formatDate(getNestedValue(item, col.key)) }}</span>
                        </slot>
                    </div>

                    <!-- Type: Custom (slot) -->
                    <div v-else-if="col.type === 'Custom'">
                         <slot :name="`cell-${col.key}`" :item="item" :value="getNestedValue(item, col.key)">
                            {{ getNestedValue(item, col.key) }}
                         </slot>
                    </div>

                    <!-- Type: Actions -->
                    <div v-else-if="col.type === 'Actions'" class="flex justify-center items-center gap-2 opacity-60 group-hover:opacity-100 transition-opacity">
                         <slot name="row-actions" :item="item"></slot>
                    </div>

                    <!-- Type: Text / Number / Default -->
                    <span v-else class="text-sm text-slate-600 font-medium">
                        {{ getNestedValue(item, col.key) }}
                    </span>

                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>
      </div>

      <!-- Pagination Footer -->
      <div v-if="items.length > 0" class="px-8 py-4 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-4 bg-slate-50/30 rounded-b-[2rem]">
        <span class="text-sm text-slate-500 text-center sm:text-left">
          {{ t('common.table.pagination.showing', { range: showingRange, total: totalItemsCount }) }}
        </span>
        
        <div class="flex items-center gap-2">
          <button 
            @click="currentPage > 1 ? currentPage-- : null" 
            :disabled="currentPage === 1"
            class="p-2 rounded-lg border cursor-pointer border-slate-200 bg-white text-slate-500 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed transition-all shadow-sm"
          >
            <ChevronLeft :size="16" />
          </button>
          
          <div class="hidden sm:flex items-center gap-1">
             <template v-for="page in totalPages" :key="page">
                <button 
                    v-if="totalPages <= 7 || (page === 1 || page === totalPages || (page >= currentPage - 1 && page <= currentPage + 1))"
                    @click="currentPage = page"
                    :class="`min-w-[32px] h-8 px-2 rounded-lg text-sm font-medium transition-all border cursor-pointer ${currentPage === page ? 'bg-teal-600 text-white border-teal-600 shadow-sm' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:border-slate-300'}`"
                >
                    {{ page }}
                </button>
                <span v-else-if="(page === currentPage - 2 && page > 1) || (page === currentPage + 2 && page < totalPages)" class="text-slate-400 px-1">...</span>
             </template>
          </div>
           <span class="sm:hidden text-sm font-medium text-slate-600">
             {{ t('common.table.pagination.page', { current: currentPage, total: totalPages }) }}
          </span>

          <button 
            @click="currentPage < totalPages ? currentPage++ : null" 
            :disabled="currentPage === totalPages"
            class="p-2 rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed transition-all shadow-sm"
          >
            <ChevronRight :size="16" />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch, nextTick } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import { Filter as FilterIcon, Plus, X, Search, RotateCcw, ChevronLeft, ChevronRight, Loader2, Type, Hash, Calendar, Check, MousePointer2, Trash2 } from 'lucide-vue-next';
import FormField from '@components/ui/forms/FormField.vue';
import FormSelect from '@components/ui/forms/FormSelect.vue';
import type { TableColumn, Filter as TableFilter, BulkAction } from '../../types/table';
import { saveTableState, loadTableState, clearTableState } from '@lib/tableStateDb';
import { API_URL } from '@lib/api-url';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();

// Prevents watchers from writing state back to Dexie/URL during initial hydration
let isInitializing = true;

const props = defineProps<{
    title?: string;
    description?: string;
    columns: TableColumn[];
    endpoint: string; // Base API URL
    searchPlaceholder?: string;
    itemKey?: string; // Unique key for v-for (default 'id')
    dataResultKey?: string; // Key in response (e.g. 'users', 'posts'). If nested use 'data.users' not supported yet simple string for now.
    tableId?: string; // Unique ID for state persistence (Dexie IndexedDB + URL query params)
    selectable?: boolean; // Enable selection mode
    pageSize?: number; // Items per page (default 10)
    defaultFilters?: TableFilter[]; // Filters applied on first load when no saved state exists
    selectAllEndpoint?: string; // Dedicated endpoint for select-all (defaults to same endpoint with large limit)
    bulkActions?: BulkAction[]; // Custom bulk action buttons (defaults to just delete)
}>();

const emit = defineEmits(['loaded', 'bulk-edit', 'bulk-delete', 'bulk-action']);

// State
const items = ref<any[]>([]);
const isLoading = ref(false);
const isDebouncing = ref(false);
const showSkeleton = ref(false); // Controls visibility of skeleton (delayed)
const searchValue = ref('');
const currentPage = ref(1);
const pageSizeValue = ref(props.pageSize || 10);
const totalItemsCount = ref(0);
const tableContainerRef = ref<HTMLElement | null>(null);
const minHeight = ref<string>('300px'); // Initial min-height
const showTableRightGlow = ref(false);

function updateTableGlow() {
  const el = tableContainerRef.value;
  if (!el) return;
  showTableRightGlow.value = el.scrollWidth - el.clientWidth - el.scrollLeft > 1;
}

const isInViewport = (el: HTMLElement | null) => {
  if (!el) return false;
  const rect = el.getBoundingClientRect();
  return rect.top < window.innerHeight && rect.bottom > 0 && rect.left < window.innerWidth && rect.right > 0;
};

const scrollHintPlayed = ref(false);

const animateScrollTo = (el: HTMLElement, from: number, to: number, duration = 500) => {
  return new Promise<void>((resolve) => {
    const start = performance.now();
    const distance = to - from;
    const step = (timestamp: number) => {
      const progress = Math.min((timestamp - start) / duration, 1);
      const ease = progress < 0.5
        ? 2 * progress * progress
        : 1 - Math.pow(-2 * progress + 2, 2) / 2; // easeInOutQuad
      el.scrollLeft = from + distance * ease;
      if (progress < 1) {
        requestAnimationFrame(step);
      } else {
        resolve();
      }
    };
    requestAnimationFrame(step);
  });
};

const runScrollHint = async () => {
  const el = tableContainerRef.value;
  if (!el || scrollHintPlayed.value) return;
  if (!isInViewport(el)) return;
  const maxScrollLeft = el.scrollWidth - el.clientWidth;
  if (maxScrollLeft <= 0) return;

  scrollHintPlayed.value = true;
  await new Promise((r) => setTimeout(r, 1000)); // 1s delay before animación
  await animateScrollTo(el, el.scrollLeft, maxScrollLeft, 500);
  await new Promise((r) => setTimeout(r, 200));
  await animateScrollTo(el, maxScrollLeft, 0, 500);
};

const heightCalculated = ref(false);

// Filters State
const filters = ref<TableFilter[]>([]);
const editingFilterId = ref<number | null>(null);
const isFilterRowOpen = ref(false);
const isAddFilterMenuOpen = ref(false);

// Selection State
const isSelectionMode = ref(false);
const selectedItems = ref<any[]>([]);
const isSelectingAll = ref(false);

const visibleColumns = computed(() => props.columns.filter(c => !c.hidden));
const filterableColumns = computed(() => props.columns.filter(c => c.type !== 'Actions'));
const searchableColumns = computed(() => props.columns.filter(c => c.searchable).map(c => c.key));

// Helpers for Filters
const getColumnDef = (key: string) => props.columns.find(c => c.key === key);

const operatorDefinitions = {
    contains: { operator: 'contains', label: t('common.table.operators.contains'), operatorKey: 'contains', legacy: ['contiene'] },
    equals: { operator: 'equals', label: t('common.table.operators.equals'), operatorKey: 'equals', legacy: ['igual'] },
    startsWith: { operator: 'startsWith', label: t('common.table.operators.startsWith'), operatorKey: 'startsWith', legacy: ['empieza con'] },
    greaterThan: { operator: 'greaterThan', label: t('common.table.operators.greaterThan'), operatorKey: 'greaterThan', legacy: ['mayor que'] },
    lessThan: { operator: 'lessThan', label: t('common.table.operators.lessThan'), operatorKey: 'lessThan', legacy: ['menor que'] },
    greaterThanOrEqual: { operator: 'greaterThanOrEqual', label: t('common.table.operators.greaterThanOrEqual'), operatorKey: 'greaterThanOrEqual', legacy: ['mayor o igual que'] },
    lessThanOrEqual: { operator: 'lessThanOrEqual', label: t('common.table.operators.lessThanOrEqual'), operatorKey: 'lessThanOrEqual', legacy: ['menor o igual que'] }
};

const getOperators = (key: string) => {
    const col = getColumnDef(key);
    const ops = operatorDefinitions;

    if (!col) return [ops.contains, ops.equals, ops.startsWith];

    switch (col.type) {
        case 'Number':
        case 'Date':
        case 'DateTime':
            return [ops.equals, ops.greaterThan, ops.lessThan, ops.greaterThanOrEqual, ops.lessThanOrEqual];
        case 'Select':
        case 'Status':
        case 'Checkbox':
            return [ops.equals];
        default:
            return [ops.contains, ops.equals, ops.startsWith];
    }
};

const getOperatorLabel = (operator: string) => {
    const allOps = Object.values(operatorDefinitions);
    const found = allOps.find(op => op.operatorKey === operator || op.operator === operator || op.legacy?.includes(operator));
    return found ? found.label : operator;
};

const getOptionsForColumn = (col: TableColumn | undefined) => {
    if (!col) return [];
    if (col.badgeOptions) return col.badgeOptions;
    if (col.type === 'Checkbox') {
        return [
            { value: true, label: t('common.table.yes'), class: 'bg-green-100 text-green-700 border-green-200' },
            { value: false, label: t('common.table.no'), class: 'bg-red-100 text-red-700 border-red-200' }
        ];
    }
    return [];
}

const getDatePart = (dateTime: unknown) => {
  if (!dateTime) return '';
  const value = String(dateTime);
  const [datePart] = value.split('T');
  return datePart.split(' ')[0] || '';
};

const getTimePart = (dateTime: unknown) => {
  if (!dateTime) return '';
  const value = String(dateTime);
  const [, timePart] = value.split('T');
  if (timePart) return timePart.slice(0, 5);
  const [, spaceTime] = value.split(' ');
  return spaceTime ? spaceTime.slice(0, 5) : '';
};

const setDateTimePart = (filter: TableFilter, date: string, time: string) => {
  if (!date && !time) {
    filter.value = '';
    return;
  }
  filter.value = time ? `${date} ${time}` : date;
};

// Debounce
const debounce = (fn: Function, delay: number) => {
  let timeoutId: ReturnType<typeof setTimeout>;
  return (...args: any[]) => {
    clearTimeout(timeoutId);
    timeoutId = setTimeout(() => fn(...args), delay);
  };
};

// Data Fetching
const loadData = async () => {
    isDebouncing.value = false;
    isLoading.value = true;
    showSkeleton.value = false;
    
    // Delay skeleton display by 300ms to avoid flicker on fast loads
    const skeletonTimeout = setTimeout(() => {
        if (isLoading.value) {
            showSkeleton.value = true;
        }
    }, 300);

    try {
        const params = new URLSearchParams({
            page: currentPage.value.toString(),
            limit: pageSizeValue.value.toString(),
            search: searchValue.value,
            searchFields: searchableColumns.value.join(',') // Sending searchable columns to API
        });

        if (filters.value.length > 0) {
            // Filter out incomplete filters for specific types (Select, Status, Checkbox)
            const activeFilters = filters.value.filter(f => {
                const col = getColumnDef(f.column);
                if (['Select', 'Status', 'Checkbox'].includes(col?.type || '')) {
                    return f.value !== '' && f.value !== null && f.value !== undefined;
                }
                return true;
            });

            if (activeFilters.length > 0) {
                params.append('filters', JSON.stringify(activeFilters));
            }
        }

        const response = await fetch(`${API_URL}${props.endpoint}?${params.toString()}`, {
            method: 'GET',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' }
        });

        if (response.ok) {
            const data = await response.json();
            // Handle different structure based on endpoint conventions
            // Expecting standard structure { users: [...], total: 100 } OR { data: [...], total: 100 }
            
            // Try to find the array in data using prop dataResultKey or heuristic
            let resultData = [];
            
            if (props.dataResultKey && Array.isArray(data[props.dataResultKey])) {
                resultData = data[props.dataResultKey];
            } else if (Array.isArray(data.data)) {
                 resultData = data.data;
            } else {
                // Fallback: look for first array property
                const keys = Object.keys(data);
                for(const k of keys) {
                    if (Array.isArray(data[k]) && k !== 'filters') { // avoid 'filters' key if returned
                        resultData = data[k];
                        break;
                    }
                }
            }

            items.value = resultData;
            // Debug: mostrar en consola el número de items y una muestra de timestamps
            try {
              const sample = Array.isArray(resultData) ? resultData.slice(0, 10) : [];
              console.debug('[GenericTable] Loaded items:', { count: Array.isArray(resultData) ? resultData.length : 0, sample });
              // Intentar mostrar eventTime/createdAt si existen
              if (sample.length > 0) {
                const times = sample.map((s: any) => ({ eventTime: s.eventTime, createdAt: s.createdAt }));
                console.debug('[GenericTable] sample times:', times);
              }
            } catch (e) {}
            totalItemsCount.value = data.total || items.value.length;
            
            // Wait for any pending DOM updates before emitting loaded
            await nextTick();
            
            // Calculate height after first load to prevent jumps
            if (!heightCalculated.value && items.value.length > 0) {
                nextTick(() => {
                    if (tableContainerRef.value) {
                         minHeight.value = `${tableContainerRef.value.clientHeight}px`;
                         heightCalculated.value = true;
                    }
                });
            }

            await nextTick();
            runScrollHint();
            emit('loaded', items.value);
        } else {
           console.error('GenericTable Error:', response.status);
        }

    } catch (e) {
        console.error('GenericTable Fetch Error:', e);
    } finally {
        clearTimeout(skeletonTimeout);
        isLoading.value = false;
        showSkeleton.value = false;
    }
};

const debouncedLoad = debounce(() => {
    currentPage.value = 1;
    loadData();
}, 500);

// Watchers
watch(searchValue, (newSearch) => {
    if (!isInitializing && props.tableId) {
        const val = newSearch || undefined;
        router.replace({ query: { ...route.query, [`${props.tableId}_search`]: val } });
        saveTableState(props.tableId, filters.value, newSearch);
    }
    isDebouncing.value = true;
    debouncedLoad();
});

watch(() => filters.value, (newFilters) => {
    if (!isInitializing && props.tableId) {
        const filtersJson = newFilters.length ? JSON.stringify(newFilters) : undefined;
        router.replace({ query: { ...route.query, [`${props.tableId}_filters`]: filtersJson } });
        saveTableState(props.tableId, newFilters, searchValue.value);
    }
    isDebouncing.value = true;
    debouncedLoad();
}, { deep: true });

watch(currentPage, loadData);

// Utilities
const getKey = (item: any) => {
    return props.itemKey ? item[props.itemKey] : item.id;
}

const getNestedValue = (obj: any, path: string) => {
    return path.split('.').reduce((prev, curr) => prev ? prev[curr] : null, obj);
}

const formatDate = (dateString: string) => {
    if (!dateString) return '-';
    return new Date(dateString).toLocaleDateString();
}

// Badge Logic
// Looks for config in column.badgeOptions
const getBadgeClass = (col: TableColumn, value: any) => {
    if (col.badgeOptions) {
        const option = col.badgeOptions.find(o => o.value === value || String(o.value) === String(value));
        return option?.class || 'bg-slate-100 text-slate-600 border-slate-200';
    }
    
    // Default Fallbacks for Checkbox if no badgeOptions
    if (col.type === 'Checkbox') {
         if (value === true || String(value) === 'true') return 'bg-green-100 text-green-700 border-green-200';
         if (value === false || String(value) === 'false') return 'bg-red-100 text-red-700 border-red-200';
    }

    return 'bg-slate-100 text-slate-600 border-slate-200';
}

const getBadgeLabel = (col: TableColumn, value: any) => {
     if (col.badgeOptions) {
        const option = col.badgeOptions.find(o => o.value === value || String(o.value) === String(value));
        return option?.label || String(value);
     }
     
     // Default Fallbacks for Checkbox if no badgeOptions
     if (col.type === 'Checkbox') {
         if (value === true || String(value) === 'true') return t('common.table.yes');
         if (value === false || String(value) === 'false') return t('common.table.no');
     }

     return String(value);
}

// Filter Actions
const handleAddFilter = (columnKey?: string) => {
    isAddFilterMenuOpen.value = false;
    
    let targetKey = typeof columnKey === 'string' ? columnKey : undefined;
    if (!targetKey && filterableColumns.value.length > 0) {
        targetKey = filterableColumns.value[0].key;
    }
    if (!targetKey) return;

    const col = getColumnDef(targetKey);
    let defaultOp = 'contains';
    if (col) {
        if (col.type === 'Number' || col.type === 'Date' || col.type === 'DateTime') defaultOp = 'equals';
        if (col.type === 'Select' || col.type === 'Status' || col.type === 'Checkbox' || col.type === 'MultiSelect') defaultOp = 'equals';
    }
    
    let defaultValue = '';
    if (col?.type === 'MultiSelect' && col.badgeOptions) {
        defaultValue = JSON.stringify(col.badgeOptions.map(o => String(o.value)));
    }
    
    const newFilter: TableFilter = { 
        id: Date.now(), 
        column: targetKey, 
        operator: defaultOp, 
        value: defaultValue 
    };
    filters.value.push(newFilter);
    editingFilterId.value = newFilter.id;
};

const handleRemoveFilter = (id: number) => {
  filters.value = filters.value.filter(f => f.id !== id);
};

const handleUpdateFilter = (updatedFilter: TableFilter) => {
  const index = filters.value.findIndex(f => f.id === updatedFilter.id);
  if (index !== -1) filters.value[index] = updatedFilter;
  editingFilterId.value = null;
};

// MultiSelect helpers
const parseMultiValue = (filter: Filter): string[] => {
  try { return JSON.parse(filter.value); } catch { return []; }
};

const isMultiSelected = (filter: TableFilter, value: string): boolean => {
  return parseMultiValue(filter).includes(value);
};

const getMultiPriority = (filter: TableFilter, value: string): number => {
  const arr = parseMultiValue(filter);
  return arr.indexOf(value) + 1;
};

const toggleMultiSelect = (filter: TableFilter, value: string) => {
  const arr = parseMultiValue(filter);
  const idx = arr.indexOf(value);
  if (idx >= 0) {
    arr.splice(idx, 1);
  } else {
    arr.push(value);
  }
  filter.value = JSON.stringify(arr);
};

const handleClearFilters = () => {
  filters.value = [];
  searchValue.value = '';
  if (props.tableId) {
    clearTableState(props.tableId);
    router.replace({
      query: {
        ...route.query,
        [`${props.tableId}_search`]: undefined,
        [`${props.tableId}_filters`]: undefined,
      },
    });
  }
};

// Selection Handlers
const toggleSelectionMode = () => {
    if (isSelectionMode.value) {
        selectedItems.value = []; // Clear selection when exiting mode
    }
    isSelectionMode.value = !isSelectionMode.value;
};

const handleSelectAll = (e: Event) => {
    const target = e.target as HTMLInputElement;
    if (target.checked) {
        selectedItems.value = items.value.map(item => getKey(item));
    } else {
        selectedItems.value = [];
    }
};

const handleSelectRow = (itemId: any) => {
    const index = selectedItems.value.indexOf(itemId);
    if (index > -1) {
        selectedItems.value.splice(index, 1);
    } else {
        selectedItems.value.push(itemId);
    }
};

const getBulkActionButtonClass = (action: BulkAction) => {
  const color = action.color || 'slate';
  if (action.variant === 'outline' || color === 'slate') {
    return 'flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-bold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 hover:text-blue-600 hover:border-blue-200 transition-all shadow-sm';
  }
  const colorMap: Record<string, string> = {
    red: 'bg-red-600 hover:bg-red-700 text-white shadow-red-600/20',
    blue: 'bg-blue-600 hover:bg-blue-700 text-white shadow-blue-600/20',
    teal: 'bg-teal-600 hover:bg-teal-700 text-white shadow-teal-600/20',
  };
  const colorClasses = colorMap[color] || colorMap.red;
  return `flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-bold ${colorClasses} transition-all shadow-sm`;
};

const handleBulkAction = (actionId: string) => {
  if (actionId === 'delete') {
    emit('bulk-delete', [...selectedItems.value]);
  }
  emit('bulk-action', { action: actionId, items: [...selectedItems.value] });
};

const handleSelectAllMatching = async () => {
  if (allMatchingSelected.value) {
    selectedItems.value = [];
    return;
  }
  isSelectingAll.value = true;
  try {
    const params = new URLSearchParams({
      page: '1',
      limit: '99999',
      search: searchValue.value,
      searchFields: searchableColumns.value.join(',')
    });
    if (filters.value.length > 0) {
      const activeFilters = filters.value.filter(f => {
        const col = getColumnDef(f.column);
        if (['Select', 'Status', 'Checkbox'].includes(col?.type || '')) {
          return f.value !== '' && f.value !== null && f.value !== undefined;
        }
        return true;
      });
      if (activeFilters.length > 0) {
        params.append('filters', JSON.stringify(activeFilters));
      }
    }
    const url = props.selectAllEndpoint || props.endpoint;
    const response = await fetch(`${API_URL}${url}?${params.toString()}`, {
      method: 'GET',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' }
    });
    if (response.ok) {
      const data = await response.json();
      let resultData: any[] = [];
      if (props.dataResultKey && Array.isArray(data[props.dataResultKey])) {
        resultData = data[props.dataResultKey];
      } else if (Array.isArray(data.data)) {
        resultData = data.data;
      } else {
        const keys = Object.keys(data);
        for (const k of keys) {
          if (Array.isArray(data[k]) && k !== 'filters') {
            resultData = data[k];
            break;
          }
        }
      }
      selectedItems.value = resultData.map(item => getKey(item));
    }
  } catch (e) {
    console.error('GenericTable SelectAll Error:', e);
  } finally {
    isSelectingAll.value = false;
  }
};

// Computed UI
const getColumnLabel = (key: string) => {
    return props.columns.find(c => c.key === key)?.label || key;
}

const totalPages = computed(() => Math.ceil(totalItemsCount.value / pageSizeValue.value));

const hasSelected = computed(() => selectedItems.value.length > 0);

const allMatchingSelected = computed(() => {
  return selectedItems.value.length === totalItemsCount.value && totalItemsCount.value > 0 && items.value.length > 0;
});

const effectiveBulkActions = computed<BulkAction[]>(() => {
  if (props.bulkActions !== undefined) return props.bulkActions;
  return [{ id: 'delete', label: t('common.delete'), icon: Trash2, color: 'red' }];
});

const showingRange = computed(() => {
  if (totalItemsCount.value === 0) return '0 - 0';
  const start = (currentPage.value - 1) * pageSizeValue.value + 1;
  const end = Math.min(currentPage.value * pageSizeValue.value, totalItemsCount.value);
  return `${start} - ${end}`;
});

onMounted(async () => {
    if (props.tableId) {
        // 1. Load persisted state from Dexie (base state, applied first)
        const saved = await loadTableState(props.tableId);
        if (saved) {
            if (saved.search) searchValue.value = saved.search;
            if (saved.filters.length > 0) {
                const validFilters = saved.filters.filter((f: Filter) =>
                    props.columns.some(c => c.key === f.column)
                );
                if (validFilters.length > 0) filters.value = validFilters;
            }
        }

        // 2. URL params take priority — used for deep-linking and cross-component navigation
        const urlSearch = route.query[`${props.tableId}_search`];
        const urlFilters = route.query[`${props.tableId}_filters`];

        if (typeof urlSearch === 'string' && urlSearch) {
            searchValue.value = urlSearch;
        }
        if (typeof urlFilters === 'string' && urlFilters) {
            try {
                const parsed = JSON.parse(urlFilters);
                const valid = parsed.filter((f: Filter) => props.columns.some(c => c.key === f.column));
                if (valid.length > 0) filters.value = valid;
            } catch { /* ignore malformed JSON */ }
        }

        // 3. Apply defaultFilters if no filters were restored from Dexie or URL
        if (filters.value.length === 0 && props.defaultFilters?.length) {
            filters.value = props.defaultFilters.map((f, i) => ({ ...f, id: Date.now() + i }));
        }
    }

    // From this point on, watchers are allowed to persist state
    isInitializing = false;

    loadData();
    nextTick(updateTableGlow);
});

defineExpose({
    loadData // Allow parent to trigger reload
});

</script>
