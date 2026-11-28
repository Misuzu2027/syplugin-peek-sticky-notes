<script lang="ts">
    import { untrack } from "svelte";
    import DialogActions from "./DialogActions.svelte";
    import TextField from "./TextField.svelte";

    let {
        label,
        placeholder = "",
        defaultValue = "",
        onSave,
        onCancel,
    }: {
        label: string;
        placeholder?: string;
        defaultValue?: string;
        onSave: (value: string) => void;
        onCancel: () => void;
    } = $props();

    // 弹窗只在打开时取一次默认值，后续输入由本地状态接管
    let value = $state(untrack(() => defaultValue));

    function save() {
        onSave(value);
    }

    function handleKeydown(event: KeyboardEvent) {
        if (event.key === "Enter" && !event.isComposing) {
            event.preventDefault();
            save();
        }
    }
</script>

<div class="b3-dialog__content sn-form">
    <section class="sn-form__section">
        <TextField bind:value {placeholder} clearable ariaLabel={label} onkeydown={handleKeydown} />
    </section>
</div>

<DialogActions onCancel={onCancel} onConfirm={save} />
