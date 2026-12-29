# Saves excel.xlsx with Excel itself, from openpyxl.xlsx. Run it on Windows, after make_workbooks.py.
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$excel = New-Object -ComObject Excel.Application
try {
  $excel.Visible = $false
  $excel.DisplayAlerts = $false
  $book = $excel.Workbooks.Open("$here\openpyxl.xlsx")
  $sheet = $book.Worksheets.Item("All & leads")
  foreach ($row in 2..4) { $sheet.Cells.Item($row, 8).Formula = "=A$row*2" }
  $book.RemovePersonalInformation = $true
  $book.SaveAs("$here\excel.xlsx", 51)
  $book.Close($false)
} finally {
  $excel.Quit()
  # Excel stays in memory until everything that came from it is let go.
  $sheet = $book = $excel = $null
  [GC]::Collect()
  [GC]::WaitForPendingFinalizers()
}
