# SDS.API - Render / Koyeb / Azure Container Apps gibi Docker destekli ortamlar için
FROM mcr.microsoft.com/dotnet/sdk:9.0 AS build
WORKDIR /src
COPY SDS.API.csproj ./
RUN dotnet restore
COPY . ./
RUN dotnet publish -c Release -o /app/publish /p:UseAppHost=false

FROM mcr.microsoft.com/dotnet/aspnet:9.0
WORKDIR /app
COPY --from=build /app/publish ./
ENV ASPNETCORE_ENVIRONMENT=Production \
    Proxy__TrustForwardedHeaders=true \
    ASPNETCORE_HTTP_PORTS=8080 \
    Database__AutoDetectLocalSqlServer=false
EXPOSE 8080
ENTRYPOINT ["dotnet", "SDS.API.dll"]
