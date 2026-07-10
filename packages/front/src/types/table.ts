export type ColumnType =
    | 'User'
    | 'Text'
    | 'Number'
    | 'Select'
    | 'MultiSelect'
    | 'Status'
    | 'Date'
    | 'DateTime'
    | 'Person'
    | 'Media'
    | 'Checkbox'
    | 'URL'
    | 'Email'
    | 'Phone'
    | 'Formula'
    | 'Relation'
    | 'Rollup'
    | 'CreatedTime'
    | 'CreatedBy'
    | 'LastEditedTime'
    | 'LastEditedBy'
    | 'Button'
    | 'Location'
    | 'ID'
    | 'Custom'
    | 'Actions'; // Special type for row actions

export interface BadgeOption {
    value: string | boolean; // The value to match
    label?: string; // Optional label to display instead of the value
    class?: string; // CSS classes for styling (bg-color, text-color, border)
}

export interface TableColumn {
    key: string;            // The key in the data object (e.g., 'name', 'role', 'user.name')
    label: string;          // Header label
    type: ColumnType;       // Data type for rendering
    hidden?: boolean;       // Hide column from visual table rendering while keeping it available for URL/state filters
    filterable?: boolean;   // Is this column filterable?
    sortable?: boolean;     // Is this column sortable? (Future implementation)
    searchable?: boolean;   // Is this included in global search?

    // Type-specific configurations
    badgeOptions?: BadgeOption[]; // For Select, Status, Checkbox (true/false)
    dateFormat?: string;    // For Date types

    // For complex types like 'User' (which might need name + email + avatar)
    subKey?: string;        // e.g., 'email' if key is 'name' for the User type

    // Async loading indicator
    async?: boolean;        // If true, shows a loader if value is undefined

    // For 'actions' type or other custom needs
    width?: string;
    align?: 'left' | 'center' | 'right';
}

export interface BulkAction {
    id: string;
    label: string;
    icon?: any;
    color?: 'red' | 'blue' | 'teal' | 'slate';
    variant?: 'solid' | 'outline';
}

export interface Filter {
    id: number;
    column: string;
    operator: string;
    value: string;
}

export interface ApiResponse<T> {
    data: T[];
    total: number;
    page: number;
    totalPages: number;
}
