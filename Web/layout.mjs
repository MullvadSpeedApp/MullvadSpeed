// Numeric values for JS APIs. CSS queries are checked against these sizes at build time.
export const icons = Object.freeze({ tiny:14, small:16, action:18, status:20, large:24, panel:28, empty:32 })
export const layout = Object.freeze({ popupGap:8, edge:12, beamRadius:28, stackedCity:784 })
export const queries = {
  media: { width:[360,480,540,605,640,700,701,layout.stackedCity,800,845,900,970], height:[510,570,580,670] },
  container: { width:[245,305,438,460,550,610,640,760,820], height:[330] }
}
