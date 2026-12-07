import { localBoardRenderBudget } from "./localBoard"

jest.mock("../../modules/screen-pinned-view", () => jest.requireActual("./screenPinnedView"))

localBoardRenderBudget("pinned")
