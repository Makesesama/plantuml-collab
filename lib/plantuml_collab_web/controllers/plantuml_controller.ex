defmodule PlantumlCollabWeb.PlantUMLController do
  use PlantumlCollabWeb, :controller

  alias PlantumlCollab.PlantUMLRenderer

  def render_svg(conn, %{"code" => code}) do
    case PlantUMLRenderer.render_svg(code) do
      {:ok, svg} ->
        conn
        |> put_resp_content_type("image/svg+xml")
        |> send_resp(200, svg)

      {:error, _reason} ->
        conn
        |> put_status(500)
        |> json(%{error: "Failed to render diagram"})
    end
  end
end
