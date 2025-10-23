defmodule PlantumlCollabWeb.Router do
  use PlantumlCollabWeb, :router

  pipeline :browser do
    plug :accepts, ["html"]
    plug :fetch_session
    plug :fetch_live_flash
    plug :put_root_layout, html: {PlantumlCollabWeb.Layouts, :root}
    plug :protect_from_forgery
    plug :put_secure_browser_headers
  end

  pipeline :api do
    plug :accepts, ["json"]
  end

  scope "/", PlantumlCollabWeb do
    pipe_through :browser

    get "/", PageController, :home
    get "/diagram/new", PageController, :new_diagram
    get "/diagram/join", PageController, :join_diagram
    live "/diagram/:id", DiagramLive
  end

  # API routes
  scope "/api", PlantumlCollabWeb do
    pipe_through :api

    post "/plantuml/render", PlantUMLController, :render_svg
  end

  # Enable LiveDashboard and Swoosh mailbox preview in development
  if Application.compile_env(:plantuml_collab, :dev_routes) do
    # If you want to use the LiveDashboard in production, you should put
    # it behind authentication and allow only admins to access it.
    # If your application does not have an admins-only section yet,
    # you can use Plug.BasicAuth to set up some basic authentication
    # as long as you are also using SSL (which you should anyway).
    import Phoenix.LiveDashboard.Router

    scope "/dev" do
      pipe_through :browser

      live_dashboard "/dashboard", metrics: PlantumlCollabWeb.Telemetry
      forward "/mailbox", Plug.Swoosh.MailboxPreview
    end
  end
end
