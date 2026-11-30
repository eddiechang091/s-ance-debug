export interface Sample {
  id: string;
  name: string;
  error: string;
}

export const samples: Sample[] = [
  {
    id: 'react-undefined',
    name: 'React TypeError',
    error: `TypeError: Cannot read properties of undefined (reading 'map')
    at UserList (file:///app/src/components/UserList.tsx:24:15)
    at renderWithHooks (file:///app/node_modules/react/dist/react.js:1234:5)
    at updateFunctionComponent (file:///app/node_modules/react-dom/dist/react-dom.js:5890:12)
    at beginWork (file:///app/node_modules/react-dom/dist/react-dom.js:7982:9)
    at HTMLUnknownElement.callCallback (file:///app/node_modules/react-dom/dist/react-dom.js:188:21)
    at Object.invokeGuardedCallbackDev (file:///app/node_modules/react-dom/dist/react-dom.js:237:22)
    
The component tried to map over data.users but data was undefined because the API fetch response was not properly validated.`,
  },
  {
    id: 'python-modulenotfound',
    name: 'Python ModuleNotFoundError',
    error: `Traceback (most recent call last):
  File "/app/server.py", line 12, in <module>
    from database import query_users
ModuleNotFoundError: No module named 'database'

/app/server.py:12: in <module>
  from database import query_users
/app/__init__.py:5: in <module>
  from .config import load_config

The module 'database' is imported but not installed in the virtual environment. It may be named differently in requirements.txt or the import path is incorrect. Check if database.py exists in the current directory or if the package is listed in pip freeze.`,
  },
  {
    id: 'eaddrinuse',
    name: 'Port Already Bound',
    error: `Error: listen EADDRINUSE: address already in use :::3000
    at Server.setupListenHandle [as _listen2] (net.js:1314:16)
    at listenInCluster (net.js:1364:8)
    at GetAddrInfoReqWrap.doListen (net.js:1503:11)
    at processTicksAndRejections (internal/timers.js:168:40)

The application tried to bind to port 3000 but another process is already listening on that port. This often happens when:
- The previous instance of the server did not shut down cleanly
- Another application is using port 3000
- The process from a prior crash is still holding the port

Use 'lsof -i :3000' on macOS/Linux or 'netstat -ano | findstr :3000' on Windows to find the offending process.`,
  },
];
