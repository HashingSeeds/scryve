import { connectedBoardRenderBudget } from "./connectedBoard"

jest.mock("../../modules/screen-pinned-view", () => jest.requireActual("./screenPinnedView"))

connectedBoardRenderBudget("pinned")
