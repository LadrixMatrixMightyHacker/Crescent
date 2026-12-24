# Montre les boutons des fenêtres du navigateur et accepte la demande d'accès au dossier.
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$A = [System.Windows.Automation.AutomationElement]; $S = [System.Windows.Automation.TreeScope]
$cond = New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)
foreach ($w in $A::RootElement.FindAll($S::Children, [System.Windows.Automation.Condition]::TrueCondition)) {
  if ($w.Current.ClassName -notlike 'Chrome_WidgetWin*') { continue }
  "FENETRE $($w.Current.Name)"
  foreach ($b in $w.FindAll($S::Descendants, $cond)) {
    "  bouton $($b.Current.Name)"
    if ($b.Current.Name -match '^(Allow on every visit|Allow this time|Edit files|Save changes|Allow)$' -and -not $done) { $done = $true; Start-Sleep 1; $b.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); "  CLIC $($b.Current.Name)"; Start-Sleep 1 }
  }
}
