import type { Snippet } from "svelte";
import type { HTMLInputAttributes } from "svelte/elements";

export type TextFieldType = "text" | "password" | "search" | "date" | "time";
export type TextWidth = "full" | "medium" | "short";

export interface FormFieldProps {
    label: string;
    desc?: string;
    /** form：弹窗固定标签列；setting：设置页标签块 + 右侧紧凑控件 */
    variant?: "form" | "setting";
    /** 标签在上、控件在下 */
    column?: boolean;
    /** 同行表单中标签占可用宽度的比例（0–1），不指定时使用通用标签列。 */
    labelRatio?: number;
    align?: "center" | "start";
    controlClass?: string;
    children: Snippet;
}

export interface TextFieldProps {
    /** Extra native attributes, e.g. ARIA combobox semantics. Value and events remain controlled here. */
    inputAttrs?: HTMLInputAttributes;
    value?: string;
    type?: TextFieldType;
    width?: TextWidth;
    placeholder?: string;
    ariaLabel?: string;
    title?: string;
    disabled?: boolean;
    readOnly?: boolean;
    clearable?: boolean;
    clearOnEscape?: boolean;
    clearLabel?: string;
    autocomplete?: HTMLInputAttributes["autocomplete"];
    spellcheck?: boolean;
    className?: string;
    oninput?: (value: string, event: InputEvent | null) => void;
    onchange?: (value: string, event: Event | null) => void;
    onkeydown?: (event: KeyboardEvent) => void;
    onblur?: (event: FocusEvent) => void;
    onclear?: () => void;
}

export interface NumberFieldProps {
    value?: number | null;
    min?: number;
    max?: number;
    step?: number;
    disabled?: boolean;
    ariaLabel?: string;
    className?: string;
    oninput?: (value: number | null, event: InputEvent | null) => void;
    onchange?: (value: number | null, event: Event | null) => void;
}

export interface SelectOption<T extends string = string> {
    value: T;
    label: string;
    disabled?: boolean;
    swatch?: string;
}

export interface SelectFieldProps<T extends string = string> {
    value?: T;
    options: SelectOption<T>[];
    disabled?: boolean;
    /** 默认占满字段宽度。列表和工具栏用紧凑模式。 */
    block?: boolean;
    ariaLabel?: string;
    title?: string;
    className?: string;
    onchange?: (value: T, event: Event) => void;
}

export interface SwitchFieldProps {
    checked?: boolean;
    disabled?: boolean;
    ariaLabel?: string;
    title?: string;
    className?: string;
    onchange?: (checked: boolean, event: Event) => void;
}

export interface CheckboxProps {
    checked?: boolean;
    /** 异步操作由外部真实状态驱动，不在点击时修改 checked。 */
    controlled?: boolean;
    label: string;
    title?: string;
    disabled?: boolean;
    className?: string;
    onchange?: (checked: boolean, event: Event) => void;
}

export interface CheckboxOption {
    value: string;
    label: string;
    title?: string;
    disabled?: boolean;
}

export interface CheckboxGroupProps {
    value?: string[];
    options: CheckboxOption[];
    summary?: string;
    clearLabel?: string;
    loading?: boolean;
    loadingLabel?: string;
    emptyLabel?: string;
    ariaLabel?: string;
    className?: string;
    onchange?: (value: string[], event: Event | null) => void;
    onclear?: () => void;
}

export type TextareaVariant = "default" | "code" | "sql";

export interface TextareaFieldProps {
    value?: string;
    variant?: TextareaVariant;
    rows?: number;
    placeholder?: string;
    ariaLabel?: string;
    title?: string;
    disabled?: boolean;
    readOnly?: boolean;
    className?: string;
    oninput?: (value: string, event: InputEvent | null) => void;
    onchange?: (value: string, event: Event | null) => void;
    onkeydown?: (event: KeyboardEvent) => void;
}

export interface DialogActionsProps {
    onCancel: () => void;
    onConfirm: () => void;
    cancelLabel?: string;
    confirmLabel?: string;
    cancelDisabled?: boolean;
    confirmDisabled?: boolean;
}
