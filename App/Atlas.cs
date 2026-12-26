using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using MullvadSpeed.Core;

namespace MullvadSpeed.App;

internal static class Places
{
    private static readonly Dictionary<string, string> Cities = (
        "tia地拉那 bue布宜诺斯艾利斯 adl阿德莱德 bne布里斯班 mel墨尔本 per珀斯 syd悉尼 vie维也纳 bru布鲁塞尔 for福塔莱萨 sao圣保罗 sof索非亚 " +
        "yyc卡尔加里 mtr蒙特利尔 tor多伦多 van温哥华 scl圣地亚哥 bog波哥大 zag萨格勒布 prg布拉格 cph哥本哈根 tll塔林 hel赫尔辛基 bod波尔多 " +
        "mrs马赛 par巴黎 ber柏林 dus杜塞尔多夫 fra法兰克福 ath雅典 hkg香港 mfm澳门 tpe台北 khh高雄 bud布达佩斯 jpu雅加达 dub都柏林 tlv特拉维夫 mil米兰 pmo巴勒莫 " +
        "osa大阪 tyo东京 kul吉隆坡 qro克雷塔罗 ams阿姆斯特丹 akl奥克兰 los拉各斯 osl奥斯陆 svg斯塔万格 lim利马 mnl马尼拉 waw华沙 lis里斯本 " +
        "buh布加勒斯特 beg贝尔格莱德 sin新加坡 bts布拉迪斯拉发 lju卢布尔雅那 jnb约翰内斯堡 bcn巴塞罗那 mad马德里 vlc瓦伦西亚 got哥德堡 mma马尔默 " +
        "sto斯德哥尔摩 zrh苏黎世 bkk曼谷 ist伊斯坦布尔 glw格拉斯哥 lon伦敦 mnc曼彻斯特 iev基辅 qas阿什本 atl亚特兰大 bos波士顿 chi芝加哥 " +
        "dal达拉斯 den丹佛 det底特律 hou休斯敦 mkc堪萨斯城 lax洛杉矶 txc麦卡伦 mia迈阿密 nyc纽约 okc俄克拉何马城 phx菲尼克斯 pdx波特兰 " +
        "rag罗利 slc盐湖城 sfo旧金山 sjc圣何塞 sea西雅图 uyk锡考克斯 was华盛顿").Split(' ').ToDictionary(s => s[..3], s => s[3..]);

    private static readonly Dictionary<string, string> Countries = (
        "al阿尔巴尼亚 ar阿根廷 au澳大利亚 at奥地利 be比利时 br巴西 bg保加利亚 ca加拿大 cl智利 co哥伦比亚 hr克罗地亚 cz捷克 dk丹麦 ee爱沙尼亚 " +
        "fi芬兰 fr法国 de德国 gr希腊 cn中国 hu匈牙利 id印度尼西亚 ie爱尔兰 il以色列 it意大利 jp日本 my马来西亚 mx墨西哥 nl荷兰 nz新西兰 " +
        "ng尼日利亚 no挪威 pe秘鲁 ph菲律宾 pl波兰 pt葡萄牙 ro罗马尼亚 rs塞尔维亚 sg新加坡 sk斯洛伐克 si斯洛文尼亚 za南非 es西班牙 se瑞典 " +
        "ch瑞士 th泰国 tr土耳其 gb英国 ua乌克兰 us美国").Split(' ').ToDictionary(s => s[..2], s => s[2..]);

    internal static string Name(RelayCity c) => Cities.GetValueOrDefault(c.CityCode, c.City);
    internal static string Country(RelayCity c) => Countries.GetValueOrDefault(CountryGroups.For(c.CountryCode), c.Country);
    internal static RelayCity? Active(Dashboard d) => d.State == "已连接"
        ? d.Cities.FirstOrDefault(c => d.Node.StartsWith(c.CountryCode + "-" + c.CityCode + "-", StringComparison.OrdinalIgnoreCase))
        : null;
}

// Orthographic projection. A drag changes the camera, never the VPN location.
internal sealed class Atlas : Control
{
    private static readonly Lazy<byte[]> Mask = new(() =>
    {
        using var resource = typeof(Atlas).Assembly.GetManifestResourceStream("MullvadSpeed.Land.bin")
            ?? throw new InvalidOperationException("缺少地球轮廓。");
        using var data = new MemoryStream();
        resource.CopyTo(data);
        return data.ToArray();
    });
    private const double Rad = Math.PI / 180;
    private double _lat = 29, _lon = 18, _zoom = 1;
    private double _zoomGoal = 1;
    private readonly Motion _camera, _focus;
    private float _lift = 1;
    private bool _turning;
    private Bitmap? _earth;
    private RelayCity? _active, _hover;
    private IReadOnlyList<RelayCity> _cities = Array.Empty<RelayCity>();
    private readonly List<(PointF Point, RelayCity City)> _hits = new();
    private readonly List<(RectangleF Bounds, RelayCity City)> _names = new();
    private bool _pressed, _drag;
    private Point _origin, _last;
    private RelayCity? _pressedCity;
    private int _hot = -1;
    private readonly ToolTip _tips = new();
    private string _legend = "";
    private float ScaleUnit => DeviceDpi / 96f;
    private float Radius => Math.Min(Width * .39f, Height * .414f) * (float)_zoom;
    private float CX => Width * .49f;
    private float CY => Height * .476f;

    internal event Action<RelayCity>? CityClicked;

    internal Atlas()
    {
        _camera = new(this); _focus = new(this);
        BackColor = Theme.Base;
        DoubleBuffered = ResizeRedraw = true;
        TabStop = true;
        AccessibleName = "全球节点地图。点击城市查看节点和测速历史，方向键旋转，正负键缩放，Home 回到当前节点。";
    }

    internal void UpdateData(Dashboard view)
    {
        var selected = Places.Active(view);
        if (ReferenceEquals(_cities, view.Cities) && selected == _active) return;
        _pressedCity = null;
        _names.Clear();
        _cities = view.Cities;
        _legend = _cities.Count == 0 ? "等待节点列表" :
            $"{_cities.Select(c => CountryGroups.For(c.CountryCode)).Distinct().Count()} 个国家和地区   ·   {_cities.Count} 座城市   ·   {_cities.Sum(c => c.Count)} 个节点";
        // A refreshed list carries new relay objects, even when the city is unchanged.
        bool moved = _active?.CountryCode != selected?.CountryCode || _active?.CityCode != selected?.CityCode;
        _active = selected;
        if (moved && selected != null) Center(animate: false);
        _hover = null;
        Invalidate();
    }

    private void Center(bool animate = true)
    {
        double lat = Math.Clamp((_active?.Latitude ?? 32) - 8, -64, 64);
        double lon = (_active?.Longitude ?? 0) + 12;
        if (animate) MoveTo(lat, lon, 1);
        else
        {
            StopMotion();
            _lat = lat; _lon = lon; _zoom = _zoomGoal = 1;
            ResetImage();
        }
    }
    private void StopMotion()
    {
        if (!_camera.Running) return;
        _camera.Stop();
        _turning = false;
        _zoomGoal = _zoom;
        ResetImage();
    }
    private void MoveTo(double lat, double lon, double zoom)
    {
        StopMotion();
        _hover = _pressedCity = null;
        var fromLat = _lat;
        var fromLon = _lon;
        var fromZoom = _zoom;
        var delta = Math.IEEERemainder(lon - fromLon, 360);
        _zoomGoal = zoom;
        _turning = delta != 0 || fromLat != lat;
        // A zoom only scales the cached sphere. Rebuild at full resolution on the last frame.
        _camera.Start(_turning ? 280 : 160, t =>
        {
            _zoom = fromZoom + (zoom - fromZoom) * t;
            _lat = fromLat + (lat - fromLat) * t;
            _lon = Math.IEEERemainder(fromLon + delta * t, 360);
            if (!_camera.Running) _turning = false;
            if (_turning || !_camera.Running) ResetImage();
            else Invalidate();
        });
    }
    private void ResetImage()
    {
        _pressedCity = null;
        _hover = null;
        _names.Clear();
        _earth?.Dispose();
        _earth = null;
        Invalidate();
    }
    protected override void OnSizeChanged(EventArgs e) { base.OnSizeChanged(e); ResetImage(); }
    protected override void OnVisibleChanged(EventArgs e)
    {
        base.OnVisibleChanged(e);
        if (!Visible) { _focus.Stop(); StopMotion(); EndGesture(); ResetImage(); }
    }
    protected override void Dispose(bool disposing)
    {
        if (disposing) { _camera.Dispose(); _focus.Dispose(); _earth?.Dispose(); _tips.Dispose(); }
        base.Dispose(disposing);
    }

    private static bool Land(byte[] mask, int x, int y)
    {
        int i = Math.Clamp(y, 0, 719) * 1440 + (x + 1440) % 1440;
        return (mask[i >> 3] & (128 >> (i & 7))) != 0;
    }
    private static int Rgb(double red, double green, double blue) =>
        unchecked((int)0xff000000) | ((int)Math.Clamp(red, 0, 255) << 16) |
        ((int)Math.Clamp(green, 0, 255) << 8) | (int)Math.Clamp(blue, 0, 255);

    private Bitmap RenderSphere(int side)
    {
        var bitmap = new Bitmap(side, side, PixelFormat.Format32bppPArgb);
        var mask = Mask.Value;
        var data = new int[side * side];
        double sin = Math.Sin(_lat * Rad), cos = Math.Cos(_lat * Rad), radius = side / 2.0;
        for (int row = 0; row < side; row++)
        {
            double y = (radius - row - .5) / radius;
            for (int col = 0; col < side; col++)
            {
                double x = (col + .5 - radius) / radius;
                double depth = 1 - x * x - y * y;
                if (depth < 0) continue;
                double z = Math.Sqrt(depth);
                double lat = Math.Asin(Math.Clamp(y * cos + z * sin, -1, 1)) / Rad;
                double lon = Math.Atan2(x, z * cos - y * sin) / Rad + _lon;
                double u = ((lon + 540) % 360) * 4, v = (90 - lat) * 4;
                int i = (int)u, j = (int)v;
                bool land = Land(mask, i, j);
                bool coast = land && (!Land(mask, i - 1, j) || !Land(mask, i + 1, j) || !Land(mask, i, j - 1) || !Land(mask, i, j + 1));
                // Directional lighting on the sphere normal, an indigo terminator
                // and a grazing ice-blue rim. Land detail stays in geographic space.
                double sun = Math.Clamp(.18 - .62 * x + .84 * y + .24 * z, 0, 1);
                double twilight = Math.Clamp(.26 + .75 * x + .32 * y - .14 * z, 0, 1);
                double rim = 1 - z;
                double air = rim * rim * (.23 + .95 * sun);
                double edge = air * rim * rim * rim;
                double facet = 0, shore = 0;
                if (land)
                {
                    // Staggered dots, filtered back to solid land near the horizon.
                    double dx = (u + ((j / 5) & 1) * 2.5) % 5 - 2.5;
                    double dy = v % 5 - 2.5;
                    double dots = Math.Max(0, 1 - (dx * dx + dy * dy) * .235);
                    double resolution = Math.Clamp((side * z - 126) / 185, 0, 1);
                    facet = (.27 + .94 * sun + .18 * twilight) *
                        (.52 + (.88 * dots - .18) * resolution);
                    shore = coast ? (.23 + .76 * sun) : 0;
                }
                double gridDistance = Math.Min(Math.Abs(Math.IEEERemainder(lon, 15)), Math.Abs(Math.IEEERemainder(lat, 15)));
                double grid = Math.Max(0, 1 - gridDistance * 4.2) * (.45 + .55 * z);
                double glint = Math.Max(0, 1 - ((x + .49) * (x + .49) + (y - .59) * (y - .59)) * 2.9);
                glint *= glint;
                data[row * side + col] = Rgb(
                    7 + 9 * sun + 30 * twilight + 55 * air + 95 * edge + 8 * grid + 69 * facet + 39 * shore + 23 * glint,
                    12 + 32 * sun + 17 * twilight + 88 * air + 115 * edge + 12 * grid + 100 * facet + 61 * shore + 45 * glint,
                    28 + 72 * sun + 62 * twilight + 139 * air + 82 * edge + 21 * grid + 111 * facet + 71 * shore + 41 * glint);
            }
        }
        var bits = bitmap.LockBits(new Rectangle(0, 0, side, side), ImageLockMode.WriteOnly, bitmap.PixelFormat);
        try { Marshal.Copy(data, 0, bits.Scan0, data.Length); }
        finally { bitmap.UnlockBits(bits); }
        return bitmap;
    }

    private bool Project(RelayCity city, out PointF point)
    {
        double lon = (city.Longitude - _lon) * Rad, lat = city.Latitude * Rad;
        double a = Math.Cos(lat) * Math.Cos(lon), b = Math.Sin(lat), tilt = _lat * Rad;
        point = new(CX + Radius * (float)(Math.Cos(lat) * Math.Sin(lon)),
            CY - Radius * (float)(b * Math.Cos(tilt) - a * Math.Sin(tilt)));
        return a * Math.Cos(tilt) + b * Math.Sin(tilt) > .025;
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        if (Width < 60 || Height < 60) return;
        var g = e.Graphics;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        float r = Radius, s = ScaleUnit;
        var sphere = new RectangleF(CX - r, CY - r, 2 * r, 2 * r);
        // Two falloffs outside the limb, with the bright side facing the light.
        float halo = r * 1.32f;
        using (var path = new GraphicsPath())
        {
            path.AddEllipse(CX - halo, CY - halo, halo * 2, halo * 2);
            using var glow = new PathGradientBrush(path);
            glow.InterpolationColors = new ColorBlend
            {
                Colors = new[] { Theme.Base, Color.FromArgb(14, 20, 42), Color.FromArgb(23, 38, 82),
                    Color.FromArgb(43, 73, 137), Color.FromArgb(88, 143, 228), Theme.Base },
                Positions = new[] { 0f, .115f, .19f, .226f, .244f, 1f }
            };
            g.FillPath(glow, path);
        }
        var stars = new Random(778);
        using var star = new SolidBrush(Color.White);
        for (int i = 0; i < 350; i++)
        {
            int x = stars.Next(Width), y = stars.Next(Height);
            int alpha = (int)(Math.Min(1, x / (Width * .17)) * stars.Next(33, 162));
            if (y >= Height - 31 * s) continue;
            float size = (i % 17 == 0 ? 2.2f : 1.24f) * s;
            star.Color = Color.FromArgb(alpha, i % 5 == 0 ? Theme.Lilac : Theme.Sky);
            g.FillEllipse(star, x, y, size, size);
        }
        if (_zoom < 1.14 && !_turning)
        {
            // Graduations are a camera guide, not invented flight paths between relays.
            using var guide = new Pen(Color.FromArgb(61, Theme.Sky), Math.Max(.8f, s * .85f));
            float d = r + 13 * s;
            for (int i = 0; i < 120; ++i)
            {
                double angle = i * Math.PI / 60;
                float x = (float)Math.Cos(angle), y = (float)Math.Sin(angle);
                float length = (i % 10 == 0 ? 6 : 2.4f) * s;
                g.DrawLine(guide, CX + d * x, CY + d * y, CX + (d + length) * x, CY + (d + length) * y);
            }
        }
        int side = Math.Clamp((int)Math.Ceiling(2 * r * 1.52), 96, _turning ? 238 : _drag ? 312 : 1120);
        _earth ??= RenderSphere(side);
        g.InterpolationMode = InterpolationMode.HighQualityBilinear;
        g.DrawImage(_earth, sphere);
        using var rim = new LinearGradientBrush(sphere, Color.FromArgb(255, 187, 243, 255),
            Color.FromArgb(53, 133, 134, 255), 57);
        using var edge = new Pen(rim, 1.45f * s);
        g.DrawEllipse(edge, sphere);
        _hits.Clear();
        foreach (var c in _cities)
        {
            if (!Project(c, out var p)) continue;
            _hits.Add((p, c));
            if (c == _active || c == _hover) continue;
            Marker(g, p, Color.FromArgb(218, 237, 255), false, s);
        }
        _names.Clear();
        if (!_drag && !_camera.Running) DrawNames(g, s);
        if (_active is not null && _hover != _active && Project(_active, out var selected))
        {
            Marker(g, selected, Theme.Mint, true, s);
            if (_hover is null && !_drag && !_turning) DrawCallout(g, selected, _active, true, s);
        }
        if (_hover is not null && Project(_hover, out var hovered))
        {
            Marker(g, hovered, _hover == _active ? Theme.Mint : Theme.White, true, s * (1 + .24f * _lift));
            DrawCallout(g, hovered, _hover, _hover == _active, s);
        }
        if (CY + r > Height - 35 * s)
        {
            using var fade = new LinearGradientBrush(new RectangleF(0, Height - 49 * s, Width, 50 * s), Color.FromArgb(0, Theme.Base), Theme.Base, 90);
            fade.InterpolationColors = new ColorBlend
            {
                Colors = new[] { Color.FromArgb(0, Theme.Base), Color.FromArgb(218, Theme.Base), Theme.Base },
                Positions = new[] { 0f, .50f, 1f }
            };
            g.FillRectangle(fade, 0, Height - 49 * s, Width, 49 * s);
        }
        DrawTools(g, s);
        Theme.Text(g, _legend, 11.5f * s, Theme.Muted, 0, Height - 30 * s, Width - 4 * s, 21 * s, center: true);
        if (Focused && ShowFocusCues) ControlPaint.DrawFocusRectangle(g, ClientRectangle, Theme.Mint, BackColor);
    }

    // Only label a few well separated cities. Labels share the marker hit test;
    // no label may cover a different marker or any map control.
    private void DrawNames(Graphics g, float s)
    {
        var used = new List<PointF>();
        if (_active != null && Project(_active, out var focus)) used.Add(focus);
        foreach (var (p, city) in _hits.OrderByDescending(h => h.City.Count))
        {
            if (city == _active || p.X < 24 * s || p.X > Width - 24 * s ||
                p.Y < 35 * s || p.Y > Height - 54 * s ||
                used.Any(q => Math.Abs(q.X - p.X) < 91 * s && Math.Abs(q.Y - p.Y) < 63 * s)) continue;
            string title = Places.Name(city);
            float width = Theme.Measure(g, title, 11.5f * s) + 12 * s;
            if (width > 99 * s) continue;
            foreach (int side in new[] { p.X > CX ? 1 : -1, p.X > CX ? -1 : 1 })
            {
                var box = new RectangleF(side == 1 ? p.X + 7 * s : p.X - 7 * s - width,
                    p.Y - 10 * s, width, 20 * s);
                var safe = RectangleF.Inflate(box, 5 * s, 4 * s);
                if (safe.Left < 3 || safe.Right > Width - 4 || safe.IntersectsWith(RectangleF.Union(Tool(0), Tool(2))) ||
                    _hits.Any(h => safe.Contains(h.Point)) || _names.Any(n => safe.IntersectsWith(n.Bounds))) continue;
                _names.Add((box, city));
                used.Add(p);
                Theme.Box(g, box, 6 * s, Color.FromArgb(166, Theme.Base), Color.Transparent);
                Theme.Text(g, title, 11.5f * s, _hover == city ? Theme.Mint : Theme.White, box.Left, box.Top, box.Width, box.Height, center: true);
                break;
            }
            if (_names.Count == 4) break;
        }
    }

    private static void Marker(Graphics g, PointF p, Color color, bool main, float s)
    {
        using var brush = new SolidBrush(Color.FromArgb(main ? 56 : 32, color));
        float a = (main ? 16 : 6) * s;
        g.FillEllipse(brush, p.X - a, p.Y - a, 2 * a, 2 * a);
        if (main)
        {
            using var ring = new Pen(color, 1.35f * s);
            g.DrawEllipse(ring, p.X - 10 * s, p.Y - 10 * s, 20 * s, 20 * s);
        }
        a = (main ? 6.4f : 3.35f) * s;
        brush.Color = Color.FromArgb(7, 15, 40);
        g.FillEllipse(brush, p.X - a, p.Y - a, 2 * a, 2 * a);
        a -= (main ? 1.6f : 1.1f) * s;
        brush.Color = color;
        g.FillEllipse(brush, p.X - a, p.Y - a, 2 * a, 2 * a);
    }
    private void DrawCallout(Graphics g, PointF p, RelayCity city, bool current, float s)
    {
        string name = Places.Name(city);
        bool detail = city == _hover;
        string caption = name + "   " + city.CityCode.ToUpperInvariant();
        var color = current ? Theme.Mint : Theme.White;
        string info = $"{city.Count} 个节点   ›";
        float w = Math.Min(Width - 20 * s, Math.Max(Theme.Measure(g, caption, 13 * s, true),
            Theme.Measure(g, info, 12 * s)) + 30 * s), h = (detail ? 54 : 33) * s;
        bool left = p.X > Width * .61f || p.X + w + 60 * s > Width;
        float dy = (p.Y > 100 * s ? -1 : 1) * (57 + (detail ? _lift * 7 : 0)) * s;
        var box = new RectangleF(Math.Clamp(left ? p.X - w - 46 * s : p.X + 46 * s, 6 * s, Math.Max(6 * s, Width - w - 6 * s)),
            Math.Clamp(p.Y + dy - h / 2, 6 * s, Math.Max(6 * s, Height - h - 34 * s)), w, h);
        // Prefer open ocean to a busy cluster of cities for the callout.
        int Overlaps(RectangleF rect) =>
            _hits.Count(t => RectangleF.Inflate(rect, 6 * s, 6 * s).Contains(t.Point)) * 4 +
            _names.Count(n => n.City != city && n.Bounds.IntersectsWith(rect));
        int overlap = Overlaps(box);
        if (overlap > 0)
        {
            foreach (var (xSign, ySign) in new[] { (1, -1), (1, 1), (-1, -1), (-1, 1) })
            {
                var other = new RectangleF(xSign < 0 ? p.X - w - 46 * s : p.X + 46 * s,
                    p.Y + ySign * Math.Abs(dy) - h / 2, w, h);
                if (other.Left < 5 * s || other.Right > Width - 6 * s || other.Top < 5 * s ||
                    other.Bottom > Height - 35 * s || other.IntersectsWith(RectangleF.Union(Tool(0), Tool(2)))) continue;
                int penalty = Overlaps(other);
                if (penalty >= overlap) continue;
                overlap = penalty;
                box = other;
                left = xSign < 0;
            }
        }
        using var pen = new Pen(Color.FromArgb(185, color), 1.15f * s) { LineJoin = LineJoin.Round };
        float tail = left ? box.Right : box.Left;
        g.DrawLines(pen, new[] { p, new PointF(tail + (left ? 13 : -13) * s, box.Top + h * .5f), new PointF(tail, box.Top + h * .5f) });
        Theme.Box(g, box, 10 * s, Color.FromArgb(246, 10, 19, 37), Color.FromArgb(151, color));
        Theme.Text(g, caption, 13 * s, color, box.X, box.Y + (detail ? 4 * s : 0), w, detail ? 24 * s : h, true, true);
        if (detail) Theme.Text(g, info, 12 * s, Theme.White, box.X, box.Y + 26 * s, w, 21 * s, center: true);
    }
    private RectangleF Tool(int n) => new(Width - 51 * ScaleUnit, Height - (148 - n * 35) * ScaleUnit, 32 * ScaleUnit, 32 * ScaleUnit);
    private int ToolAt(Point p)
    {
        for (int i = 0; i < 3; i++) if (Tool(i).Contains(p)) return i;
        return -1;
    }
    private void DrawTools(Graphics g, float s)
    {
        for (int i = 0; i < 3; i++)
        {
            var b = Tool(i);
            Theme.Box(g, b, 8 * s, i == _hot ? Theme.Hover : Theme.Panel, Theme.Border);
            float x = b.X + b.Width / 2, y = b.Y + b.Height / 2;
            using var p = new Pen(i == _hot ? Theme.Mint : Theme.White, 1.45f * s);
            if (i == 2)
            {
                g.DrawEllipse(p, x - 5 * s, y - 5 * s, 10 * s, 10 * s);
                g.DrawLine(p, x, y - 8 * s, x, y - 4 * s); g.DrawLine(p, x, y + 4 * s, x, y + 8 * s);
                g.DrawLine(p, x - 8 * s, y, x - 4 * s, y); g.DrawLine(p, x + 4 * s, y, x + 8 * s, y);
            }
            else
            {
                g.DrawLine(p, x - 5 * s, y, x + 5 * s, y);
                if (i == 0) g.DrawLine(p, x, y - 5 * s, x, y + 5 * s);
            }
        }
    }
    private RelayCity? CityAt(Point pointer)
    {
        if (!ClientRectangle.Contains(pointer) || pointer.Y >= Height - 32 * ScaleUnit || ToolAt(pointer) >= 0)
            return null;

        // Use the current camera even if a resize or zoom is waiting for a repaint.
        // The nearest visible centre wins when markers overlap.
        RelayCity? nearest = null;
        float distance = 100 * ScaleUnit * ScaleUnit;
        foreach (var city in _cities)
        {
            if (!Project(city, out var p) || p.X < 0 || p.X >= Width || p.Y < 0 ||
                p.Y >= Height - 32 * ScaleUnit || ToolAt(Point.Round(p)) >= 0) continue;
            float dx = p.X - pointer.X, dy = p.Y - pointer.Y;
            float squared = dx * dx + dy * dy;
            if (squared >= distance) continue;
            nearest = city;
            distance = squared;
        }
        if (!_camera.Running)
            foreach (var label in _names)
                if (label.Bounds.Contains(pointer)) return label.City;
        return nearest;
    }

    private bool MovedBeyondClick(Point pointer)
    {
        float threshold = 4 * ScaleUnit;
        return Math.Abs(pointer.X - _origin.X) >= threshold || Math.Abs(pointer.Y - _origin.Y) >= threshold;
    }

    protected override void OnMouseDown(MouseEventArgs e)
    {
        base.OnMouseDown(e);
        if (e.Button != MouseButtons.Left) return;
        Focus();
        int tool = ToolAt(e.Location);
        if (tool >= 0) { if (tool == 2) Center(); else Zoom(tool == 0 ? 1 : -1); return; }
        StopMotion();
        _origin = _last = e.Location;
        _pressedCity = CityAt(e.Location);
        _pressed = true;
        Capture = true;
    }
    protected override void OnMouseMove(MouseEventArgs e)
    {
        base.OnMouseMove(e);
        if (_pressed && !_drag)
        {
            if (!MovedBeyondClick(e.Location)) return;
            _drag = true;
            Cursor = Cursors.SizeAll;
        }
        if (_drag)
        {
            if (Radius <= 0) return;
            _lon = Math.IEEERemainder(_lon - (e.X - _last.X) * 65 / Radius, 360);
            _lat = Math.Clamp(_lat + (e.Y - _last.Y) * 65 / Radius, -88, 88);
            _last = e.Location; ResetImage(); return;
        }
        int next = ToolAt(e.Location);
        var hit = _camera.Running ? null : CityAt(e.Location);
        if (_hover == hit && next == _hot) return;
        _hover = hit; _hot = next;
        _focus.Stop();
        _lift = hit == null ? 1 : 0;
        if (hit != null) _focus.Start(215, t => { _lift = t; Invalidate(); });
        _tips.SetToolTip(this, next switch { 0 => "放大", 1 => "缩小", 2 => "定位当前出口", _ => "" });
        Cursor = next >= 0 || hit != null ? Cursors.Hand : Cursors.SizeAll;
        Invalidate();
    }

    protected override void OnMouseUp(MouseEventArgs e)
    {
        base.OnMouseUp(e);
        if (e.Button != MouseButtons.Left || !_pressed) return;
        var city = _pressedCity;
        bool clicked = city is not null && !_drag && !MovedBeyondClick(e.Location) && CityAt(e.Location) == city;
        EndGesture();
        if (clicked) CityClicked?.Invoke(city!);
    }

    private void EndGesture()
    {
        bool redraw = _drag;
        _pressedCity = null;
        _pressed = _drag = false;
        if (Capture) Capture = false;
        if (redraw) ResetImage();
    }

    protected override void OnMouseCaptureChanged(EventArgs e)
    {
        base.OnMouseCaptureChanged(e);
        if (!Capture && (_pressed || _drag)) EndGesture();
    }
    protected override void OnMouseLeave(EventArgs e)
    {
        _focus.Stop();
        base.OnMouseLeave(e); _hover = null; _hot = -1; Invalidate();
    }
    private void Zoom(int steps)
    {
        if (!_pressed) MoveTo(_lat, _lon, Math.Clamp(_zoomGoal * Math.Pow(1.14, steps), .67, 2.6));
        else _pressedCity = null;
    }
    protected override void OnMouseWheel(MouseEventArgs e) { Zoom(Math.Sign(e.Delta)); base.OnMouseWheel(e); }
    protected override bool IsInputKey(Keys keyData) => keyData is Keys.Left or Keys.Right or Keys.Up or Keys.Down || base.IsInputKey(keyData);
    protected override void OnKeyDown(KeyEventArgs e)
    {
        base.OnKeyDown(e);
        switch (e.KeyCode)
        {
            case Keys.Left: StopMotion(); _lon -= 10; break;
            case Keys.Right: StopMotion(); _lon += 10; break;
            case Keys.Up: StopMotion(); _lat = Math.Min(88, _lat + 8); break;
            case Keys.Down: StopMotion(); _lat = Math.Max(-88, _lat - 8); break;
            case Keys.Home: Center(); break;
            case Keys.Add: case Keys.Oemplus: Zoom(1); break;
            case Keys.Subtract: case Keys.OemMinus: Zoom(-1); break;
            default: return;
        }
        _lon = Math.IEEERemainder(_lon, 360);
        e.Handled = true;
        if (!_camera.Running) ResetImage();
    }
}
