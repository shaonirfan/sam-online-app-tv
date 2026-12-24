/* Stand-in for PotPlayer in the tests: notes its command line, answers position questions, closes after 9 s. */
#include <windows.h>
#include <stdio.h>
#include <string.h>
static LRESULT CALLBACK proc(HWND h, UINT m, WPARAM w, LPARAM l) {
  if (m == WM_USER) return w == 0x5002 ? 600000 : w == 0x5004 ? 180000 : 0;
  if (m == WM_TIMER) { PostQuitMessage(0); return 0; }
  return DefWindowProcA(h, m, w, l);
}
int WINAPI WinMain(HINSTANCE i, HINSTANCE p, LPSTR line, int s) {
  char f[MAX_PATH]; GetModuleFileNameA(NULL, f, MAX_PATH); strcpy(strrchr(f, '\\') + 1, "args.txt");
  FILE *o = fopen(f, "w"); fputs(line, o); fclose(o);
  WNDCLASSA c = {0}; c.lpfnWndProc = proc; c.hInstance = i; c.lpszClassName = "PotPlayer64"; RegisterClassA(&c);
  HWND h = CreateWindowA("PotPlayer64", "film - PotPlayer", WS_OVERLAPPEDWINDOW | WS_VISIBLE, 900, 500, 300, 200, NULL, NULL, i, NULL);
  SetTimer(h, 1, 9000, NULL);
  MSG m; while (GetMessageA(&m, NULL, 0, 0) > 0) DispatchMessageA(&m);
  return 0;
}
