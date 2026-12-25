using System.Drawing.Drawing2D;
using MullvadSpeed.Core;

namespace MullvadSpeed.App;

public sealed partial class TrayApp
{
    private sealed partial class CityPanel
    {
        private sealed class CitySurface : Panel
        {
            internal CitySurface() { DoubleBuffered = ResizeRedraw = true; }
        }

        private readonly CitySurface rail = new() { Visible = false, BackColor = Theme.Panel };
        private readonly Motion sweep;
        private float beamPhase;
        private string measureStatus = "", activeHost = "";
        private int hoveredRow = -1;
        private string metric = "", metricLabel = "";
        private Rectangle listBox, detailBox;
        private float scale = 1;
        private int Dip(int units) => (int)Math.Round(units * scale);

        private void StyleRelayList()
        {
            selected.BackColor = detail.BackColor = Theme.Panel;
            foreach (var table in new[] { nodes, history })
            {
                table.GridColor = Color.FromArgb(31, 39, 58);
                table.AlternatingRowsDefaultCellStyle.BackColor = Theme.Panel;
                table.DefaultCellStyle.SelectionBackColor = Color.FromArgb(24, 43, 60);
                table.ColumnHeadersDefaultCellStyle.BackColor =
                    table.ColumnHeadersDefaultCellStyle.SelectionBackColor = Theme.Panel;
                table.ColumnHeadersDefaultCellStyle.ForeColor =
                    table.ColumnHeadersDefaultCellStyle.SelectionForeColor = Muted;
                table.ColumnHeadersDefaultCellStyle.WrapMode = DataGridViewTriState.False;
                table.ColumnHeadersDefaultCellStyle.Padding = table == history ? new Padding(1, 0, 1, 0) : new Padding(4, 0, 4, 0);
            }
            for (int i = 3; i < history.Columns.Count; i++)
                history.Columns[i].HeaderCell.Style.Alignment = DataGridViewContentAlignment.MiddleRight;
            history.Columns[0].DefaultCellStyle.ForeColor =
                history.Columns[2].DefaultCellStyle.ForeColor = Muted;
            history.Columns[4].DefaultCellStyle.ForeColor = Theme.Sky;
            nodes.CellPainting += PaintRelay;
            nodes.CellMouseEnter += (_, e) => HoverRow(e.RowIndex);
            nodes.MouseLeave += (_, _) => HoverRow(-1);
            nodes.Scroll += (_, _) => HoverRow(-1);
            body.Paint += PaintPanels;
            rail.Paint += PaintProbe;
            rail.AccessibleRole = AccessibleRole.ProgressBar;
            body.Controls.Add(rail);
        }

        private void HoverRow(int row)
        {
            if (hoveredRow == row) return;
            var old = hoveredRow;
            hoveredRow = row;
            if (old >= 0 && old < nodes.RowCount) nodes.InvalidateRow(old);
            if (row >= 0 && row < nodes.RowCount) nodes.InvalidateRow(row);
        }

        private void PaintPanels(object? sender, PaintEventArgs e)
        {
            if (listBox.Width < 1 || detailBox.Width < 1) return;
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            Theme.Box(g, listBox, Dip(15), Theme.Panel, Theme.Border);
            Theme.Box(g, detailBox, Dip(15), Theme.Panel, Theme.Border);
            if (metric.Length == 0) return;
            int x = detailBox.Right - Dip(129), y = detailBox.Top + Dip(8);
            Theme.Text(g, metric, 21 * scale, Accent, x, y, Dip(111), Dip(30), true, face: Theme.Latin, right: true);
            Theme.Text(g, metricLabel + "  Mb/s", 11 * scale, Muted, x, y + Dip(30), Dip(111), Dip(19), right: true);
        }

        private void PaintRelay(object? sender, DataGridViewCellPaintingEventArgs e)
        {
            if (e.RowIndex < 0 || e.ColumnIndex < 0 || e.Graphics is not { } g) return;
            var row = nodes.Rows[e.RowIndex];
            if (row.Tag is not Relay relay) return;
            int col = e.ColumnIndex;
            var b = e.CellBounds;
            var state = g.Save();
            g.SetClip(b, CombineMode.Intersect);
            g.SmoothingMode = SmoothingMode.AntiAlias;
            var active = relay.Hostname == activeHost;
            var chosen = (e.State & DataGridViewElementStates.Selected) != 0;
            var bg = chosen ? Color.FromArgb(20, 49, 57) : active ? Color.FromArgb(29, 39, 69)
                : e.RowIndex == hoveredRow ? Theme.Hover : Theme.Panel;
            using (var brush = new SolidBrush(bg)) g.FillRectangle(brush, b);
            using (var pen = new Pen(chosen ? Color.FromArgb(35, 71, 76) : nodes.GridColor))
                g.DrawLine(pen, b.Left, b.Bottom - 1, b.Right, b.Bottom - 1);

            int x = b.X + Dip(4), width = b.Width - Dip(8);
            if (chosen && col == (nodes.Columns[0].Visible ? 0 : 1))
                Theme.Box(g, new RectangleF(b.Left, b.Top + Dip(7), Dip(3), b.Height - Dip(14)), Dip(2), Accent, Color.Transparent);
            string label = e.FormattedValue?.ToString() ?? "";
            var color = e.CellStyle?.ForeColor ?? Ink;
            if (col == 0)
            {
                bool podium = label is "01" or "02" or "03";
                color = label == "01" ? Accent : podium ? Theme.Sky : Muted;
                if (podium)
                {
                    var badge = new RectangleF(b.Left + (b.Width - Dip(24)) / 2f, b.Top + (b.Height - Dip(22)) / 2f, Dip(24), Dip(22));
                    Theme.Box(g, badge, Dip(6), Color.FromArgb(28, color), Color.Transparent);
                }
                Theme.Text(g, label, 12 * scale, color, b.X, b.Y, b.Width, b.Height, podium, true, Theme.Latin);
            }
            else if (col == 1)
            {
                if (color == Accent || color == Theme.Amber || active)
                {
                    using var dot = new SolidBrush(active ? Theme.Lilac : color);
                    g.FillEllipse(dot, x + Dip(2), b.Top + b.Height / 2f - Dip(3), Dip(6), Dip(6));
                    x += Dip(12);
                    width -= Dip(12);
                }
                float size = 13 * scale;
                if (width > 0) size = Math.Max(10 * scale, Math.Min(size, size * width / Math.Max(1, Theme.Measure(g, label, size, chosen, Theme.Latin))));
                Theme.Text(g, label, size, color, x, b.Y, width, b.Height, chosen, face: Theme.Latin);
            }
            else if (col == 3)
            {
                bool plotted = row.Cells[col].Tag is double;
                if (row.Cells[col].Tag is double portion)
                {
                    int end = b.Right - Dip(6), y = b.Bottom - Dip(7);
                    using var track = new Pen(Theme.Border, Dip(2));
                    g.DrawLine(track, x, y, end, y);
                    int bar = (int)Math.Round((end - x) * portion * barProgress);
                    if (bar > 0)
                    {
                        using var solid = new Pen(portion >= 1 ? Accent : Theme.Sky, Dip(2));
                        g.DrawLine(solid, x, y, x + bar, y);
                    }
                }
                if (active && label == "待测") { label = "进行中"; color = Theme.Lilac; }
                Theme.Text(g, label, 13 * scale, color, x, b.Y - (plotted ? Dip(3) : 0), width - Dip(2), b.Height,
                    plotted, face: label.Length > 0 && char.IsDigit(label[0]) ? Theme.Latin : Theme.Chinese, right: true);
            }
            else Theme.Text(g, label, 12 * scale, col == 2 ? Muted : Ink, x, b.Y, width, b.Height, right: col > 2);
            g.Restore(state);
            e.Paint(e.ClipBounds, DataGridViewPaintParts.Focus);
            e.Handled = true;
        }

        private void SetProbeStatus(Dashboard view)
        {
            bool show = Visible && body.Visible && view.Busy && displayed is { Running: true };
            if (!show)
            {
                sweep.Stop();
                measureStatus = activeHost = "";
                if (rail.Visible) { rail.Visible = false; PerformLayout(); }
                return;
            }
            if (!rail.Visible) { rail.Visible = true; PerformLayout(); }
            string message = stopping ? "正在停止，等待恢复核验…" : view.Message;
            if (measureStatus != message)
            {
                measureStatus = message;
                // Highlight only a complete hostname that the engine actually reported.
                activeHost = city?.Relays.FirstOrDefault(r =>
                    measureStatus.EndsWith(" " + r.Hostname, StringComparison.Ordinal))?.Hostname ?? "";
                nodes.Invalidate();
            }
            rail.AccessibleName = $"{measureStatus}，已完成 {displayed!.Rows.Count} / {displayed.Total}";
            rail.Invalidate();
            if (!sweep.Running && Motion.Allowed(rail))
                sweep.Loop(2200, t => { beamPhase = t; rail.Invalidate(); });
        }

        private void PaintProbe(object? sender, PaintEventArgs e)
        {
            if (displayed is not { Running: true } round || rail.Width <= Dip(24)) return;
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            var box = new RectangleF(1, 1, rail.Width - 2, rail.Height - 2);
            Theme.Box(g, box, Dip(10), Color.FromArgb(23, 35, 55), Theme.Border);
            Theme.Beam(g, box, Dip(10), Accent, beamPhase);
            int left = Dip(14), width = rail.Width - 2 * left;
            string fraction = $"{round.Rows.Count} / {round.Total}";
            Theme.Text(g, measureStatus, 12.5f * scale, Ink, left, Dip(4), width - Dip(75), Dip(26), true);
            Theme.Text(g, fraction, 13 * scale, Accent, left + width - Dip(72), Dip(4), Dip(72), Dip(26), true, face: Theme.Latin, right: true);
            int y = Dip(32), total = Math.Max(1, round.Total);
            float step = (float)width / total;
            if (step >= Dip(5))
            {
                using var off = new SolidBrush(Theme.Border);
                using var on = new SolidBrush(Accent);
                for (int i = 0; i < total; i++)
                    g.FillRectangle(i < round.Rows.Count ? on : off, left + i * step, y, step - Dip(2), Dip(4));
            }
            else
            {
                using var track = new Pen(Theme.Border, Dip(4));
                using var fill = new Pen(Accent, Dip(4));
                g.DrawLine(track, left, y, left + width, y);
                g.DrawLine(fill, left, y, left + step * round.Rows.Count, y);
            }
        }
    }
}
