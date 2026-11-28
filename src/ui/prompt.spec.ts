import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ dialog: vi.fn(), close: vi.fn() }));
vi.mock("@/libs/dialog", () => ({ svelteDialog: mocks.dialog }));
import { promptDialogSync } from "./prompt";

beforeEach(() => { vi.clearAllMocks(); mocks.dialog.mockReturnValue({ close: mocks.close }); });
describe("sticky rename prompt completion", () => {
    it("settles as cancelled when the host dismisses the dialog", async () => {
        const result = promptDialogSync({ title: "Rename", label: "Title" });
        mocks.dialog.mock.calls[0][0].callback();
        expect(await result).toBeNull();
    });
    it("preserves a saved title when closing also invokes the host destroy callback", async () => {
        const result = promptDialogSync({ title: "Rename", label: "Title" });
        const options = mocks.dialog.mock.calls[0][0];
        mocks.close.mockImplementationOnce(() => options.callback());
        options.props.onSave("Updated");
        expect(await result).toBe("Updated"); expect(mocks.close).toHaveBeenCalledTimes(1);
    });
});
