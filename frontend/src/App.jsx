import { Routes, Route } from "react-router";
import DocList from "./pages/DocList";
// import EditorPage from "./pages/EditorPage";
import { API_URL } from "./lib/config";

function App() {

  
  return (
    <Routes>
      <Route path="/" element={<DocList />} />
      {/* <Route path="/docs/:id" element={<EditorPage />} /> */}
    </Routes>
  );
}

export default App;