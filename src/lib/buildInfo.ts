export const buildInfo = {
  id: typeof __BUILD_ID__ === "string" ? __BUILD_ID__ : "development",
  time: typeof __BUILD_TIME__ === "string" ? __BUILD_TIME__ : "",
};
