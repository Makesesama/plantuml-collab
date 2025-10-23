defmodule PlantumlCollabWeb.DiagramLive do
  @moduledoc """
  LiveView for collaborative PlantUML diagram editing.
  """
  use PlantumlCollabWeb, :live_view

  @impl true
  def mount(%{"id" => doc_id}, _session, socket) do
    {:ok,
     socket
     |> assign(:doc_id, doc_id)
     |> assign(:page_title, "PlantUML Diagram - #{doc_id}")}
  end

  @impl true
  def render(assigns) do
    ~H"""
    <div class="h-screen flex flex-col">
      <header class="bg-gray-800 text-white p-4 flex justify-between items-center">
        <h1 class="text-xl font-bold">PlantUML Collaborative Editor</h1>
        <div class="flex gap-4 items-center">
          <div id="presence-list" phx-hook="PresenceIndicator" class="flex gap-2">
            <%!-- Active users will be shown here via JavaScript --%>
          </div>
          <button
            type="button"
            phx-click={JS.dispatch("plantuml:copy-link")}
            class="px-4 py-2 bg-blue-600 hover:bg-blue-700 rounded"
          >
            Share Link
          </button>
        </div>
      </header>

      <div class="flex-1 flex overflow-hidden">
        <%!-- Editor panel --%>
        <div class="w-1/2 flex flex-col border-r border-gray-300">
          <div class="bg-gray-100 p-2 font-semibold border-b border-gray-300">
            Editor
          </div>
          <div class="flex-1 overflow-hidden">
            <textarea
              id="plantuml-editor"
              phx-hook="PlantUMLEditor"
              data-doc-id={@doc_id}
              class="w-full h-full p-4 font-mono text-sm resize-none focus:outline-none"
              placeholder="@startuml\nAlice -> Bob: Hello\n@enduml"
            ></textarea>
          </div>
        </div>

        <%!-- Preview panel --%>
        <div class="w-1/2 flex flex-col bg-gray-50">
          <div class="bg-gray-100 p-2 font-semibold border-b border-gray-300">
            Preview
          </div>
          <div class="flex-1 overflow-auto p-4">
            <div
              id="plantuml-preview"
              phx-hook="PlantUMLPreview"
              class="flex items-center justify-center min-h-full"
            >
              <%!-- SVG preview will be rendered here --%>
            </div>
          </div>
        </div>
      </div>
    </div>
    """
  end
end
